$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Write-Step([string]$Message) { Write-Host "`n== $Message ==" -ForegroundColor Cyan }
function Invoke-Robocopy([string]$Source, [string]$Destination, [string[]]$ExtraArgs = @()) {
    & robocopy.exe $Source $Destination /E /COPY:DAT /DCOPY:DAT /R:2 /W:1 /NFL /NDL /NJH /NJS @ExtraArgs | Out-Host
    if ($LASTEXITCODE -ge 8) { throw "Robocopy failed with exit code $LASTEXITCODE ($Source -> $Destination)." }
}

$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$ReactRoot = Join-Path $ProjectRoot 'source-react'
$WebSource = Join-Path $ProjectRoot 'rotc'
$Target = 'C:\xampp\htdocs\rotc'
$Htdocs = 'C:\xampp\htdocs'
$Php = 'C:\xampp\php\php.exe'
$QrPrivateDir = 'C:\xampp\rotc-private'
$QrKeyPath = Join-Path $QrPrivateDir 'cadet-qr.key'

Write-Step 'Checking project and XAMPP paths'
foreach ($path in @($ReactRoot, $WebSource, (Join-Path $ProjectRoot 'package.json'), (Join-Path $ProjectRoot 'package-lock.json'), $Php, $Htdocs)) {
    if (-not (Test-Path -LiteralPath $path)) { throw "Required path not found: $path" }
}
if (-not (Test-Path -LiteralPath (Join-Path $WebSource 'api\auth.php'))) { throw 'The package is missing rotc\api\auth.php.' }
if (-not (Test-Path -LiteralPath (Join-Path $WebSource 'api\officers.php'))) { throw 'The package is missing rotc\api\officers.php.' }

Write-Step 'Checking PHP and Node versions'
$phpVersionText = (& $Php -r 'echo PHP_VERSION;').Trim()
if ([version]$phpVersionText -lt [version]'8.1') { throw "PHP 8.1 or newer is required. Detected $phpVersionText." }
$phpModules = & $Php -m
foreach ($requiredModule in @('PDO', 'pdo_mysql', 'mbstring')) {
    if (-not ($phpModules | Where-Object { $_.Trim() -ieq $requiredModule })) {
        throw "PHP extension '$requiredModule' is not enabled. Enable it in C:\xampp\php\php.ini, restart Apache, and run this installer again."
    }
}
$nodeCommand = Get-Command 'node.exe' -ErrorAction SilentlyContinue
$npmCommand = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
if (-not $nodeCommand -or -not $npmCommand) { throw 'Node.js and npm.cmd were not found in PATH. Install Node.js 26 LTS, reopen PowerShell, and retry.' }
$nodeVersionText = (& $nodeCommand.Source -p 'process.versions.node').Trim()
$nodeMajor = [int]($nodeVersionText.Split('.')[0])
if ($nodeMajor -lt 26) { throw "Node.js 26 LTS is required. Detected $nodeVersionText." }
Write-Host "PHP $phpVersionText; Node.js $nodeVersionText. Required PHP extensions found."

Write-Step 'Preserving permanent QR key'
if (-not (Test-Path -LiteralPath $QrKeyPath)) {
    if (Test-Path -LiteralPath $Target) {
        $KeyPreparationScript = Join-Path $ProjectRoot 'scripts\prepare-qr-key.php'
        if (-not (Test-Path -LiteralPath $KeyPreparationScript)) { throw 'The existing website has no permanent QR key. The safe one-time migration helper is missing; do not create a replacement key manually.' }
        Write-Host 'Checking whether the database contains any previously assigned permanent QR codes...' -ForegroundColor Yellow
        & $Php $KeyPreparationScript
        if ($LASTEXITCODE -ne 0) { throw 'The permanent QR key could not be safely initialized. Restore the original key if permanent QR records already exist.' }
    } else {
        New-Item -ItemType Directory -Path $QrPrivateDir -Force | Out-Null
        $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
        $keyBytes = New-Object byte[] 32
        try { $rng.GetBytes($keyBytes) } finally { $rng.Dispose() }
        [System.IO.File]::WriteAllText($QrKeyPath, [Convert]::ToBase64String($keyBytes), [System.Text.Encoding]::ASCII)
        Write-Host "Created permanent QR key outside htdocs: $QrKeyPath" -ForegroundColor Green
    }
} else {
    $existingKey = [Convert]::FromBase64String((Get-Content -LiteralPath $QrKeyPath -Raw).Trim())
    if ($existingKey.Length -ne 32) { throw "The existing permanent QR key is invalid: $QrKeyPath. Restore the original key from backup; do not replace it." }
    Write-Host "Preserving existing permanent QR key: $QrKeyPath" -ForegroundColor Green
}

Write-Step 'Installing frontend dependencies'
Push-Location $ProjectRoot
try {
    & $npmCommand.Source ci
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed with exit code $LASTEXITCODE. Check internet access and package registry settings, then retry." }

    Write-Step 'Running PHP regression tests before deployment'
    $phpTestFiles = Get-ChildItem -LiteralPath (Join-Path $ProjectRoot 'tests') -Filter '*.php' -File
    foreach ($test in $phpTestFiles) {
        Write-Host "-- $($test.Name)" -ForegroundColor DarkCyan
        & $Php $test.FullName
        if ($LASTEXITCODE -ne 0) { throw "PHP regression test failed: $($test.Name). The existing XAMPP application has not been replaced." }
    }

    Write-Step 'Running frontend unit tests before deployment'
    $nodeTestFiles = Get-ChildItem -LiteralPath (Join-Path $ProjectRoot 'source-react\tests') -Filter '*.test.js' -File
    if ($nodeTestFiles.Count -gt 0) {
        $nodeTestArgs = @('--experimental-strip-types', '--test') + @($nodeTestFiles | ForEach-Object { $_.FullName })
        & $nodeCommand.Source @nodeTestArgs
        if ($LASTEXITCODE -ne 0) { throw 'Frontend unit tests failed. The existing XAMPP application has not been replaced.' }
    }

    Write-Step 'Building the production frontend'
    & $npmCommand.Source run build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed with exit code $LASTEXITCODE. The existing XAMPP application has not been replaced." }
    $DistRoot = Join-Path $ProjectRoot 'dist'
    $BuiltIndex = Join-Path $DistRoot 'index.html'
    $BuiltAssets = Join-Path $DistRoot 'assets'
    if (-not (Test-Path -LiteralPath $BuiltIndex) -or -not (Test-Path -LiteralPath $BuiltAssets)) { throw 'Vite did not create the deployable frontend under dist/. The existing XAMPP application has not been replaced.' }
    $BuiltJs = Get-ChildItem -LiteralPath $BuiltAssets -Filter '*.js' -File -ErrorAction SilentlyContinue
    if (-not $BuiltJs -or $BuiltJs.Count -lt 1) { throw 'The built frontend JavaScript bundle is missing. The existing XAMPP application has not been replaced.' }
    Write-Host "Frontend build verified: $($BuiltJs.Count) JavaScript bundle(s)." -ForegroundColor Green
}
finally { Pop-Location }

Write-Step 'Preparing a staged web copy'
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$Stage = Join-Path $Htdocs "rotc-stage-$Stamp"
$Backup = Join-Path $Htdocs "rotc-backup-v5.3-$Stamp"
New-Item -ItemType Directory -Path $Stage -Force | Out-Null
try {
    Invoke-Robocopy $WebSource $Stage
    # Replace only the old frontend build with a clean dist/ build; keep PHP API source intact.
    $StageAssets = Join-Path $Stage 'assets'
    if (Test-Path -LiteralPath $StageAssets) { Remove-Item -LiteralPath $StageAssets -Recurse -Force }
    if (-not (Test-Path -LiteralPath $DistRoot)) { throw 'The dist folder is missing. Build the frontend before deployment.' }
    Invoke-Robocopy $DistRoot $Stage

    # Create the private SQL backup folder outside htdocs.
    $PrivateBackupDir = Join-Path $QrPrivateDir 'backups'
    New-Item -ItemType Directory -Path $PrivateBackupDir -Force | Out-Null

    # Preserve existing cadet photos and user-uploaded files.
    $OldUploads = Join-Path $Target 'uploads'
    $StageUploads = Join-Path $Stage 'uploads'
    if (Test-Path -LiteralPath $OldUploads) {
        New-Item -ItemType Directory -Path $StageUploads -Force | Out-Null
        Invoke-Robocopy $OldUploads $StageUploads
    }
    $CadetPhotoDirectory = Join-Path $StageUploads 'cadet-photos'
    New-Item -ItemType Directory -Path $CadetPhotoDirectory -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $CadetPhotoDirectory '.htaccess') -Value @('Options -Indexes', 'Require all denied') -Encoding ASCII

    Write-Step 'Checking PHP syntax in the staged API'
    $phpFiles = Get-ChildItem -LiteralPath (Join-Path $Stage 'api') -Filter '*.php' -File
    if ($phpFiles.Count -lt 20) { throw "Expected the complete API set; found only $($phpFiles.Count) PHP files." }
    foreach ($file in $phpFiles) {
        & $Php -l $file.FullName | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "PHP syntax check failed: $($file.Name). Existing XAMPP application has not been replaced." }
    }

    Write-Step 'Backing up and deploying the website'
    $hadTarget = Test-Path -LiteralPath $Target
    if ($hadTarget) { Move-Item -LiteralPath $Target -Destination $Backup }
    try {
        Move-Item -LiteralPath $Stage -Destination $Target
    }
    catch {
        if ($hadTarget -and (Test-Path -LiteralPath $Backup) -and -not (Test-Path -LiteralPath $Target)) {
            Move-Item -LiteralPath $Backup -Destination $Target
        }
        throw
    }
    Write-Host "Deployment completed." -ForegroundColor Green
    if ($hadTarget) { Write-Host "Previous website backup: $Backup" -ForegroundColor Green }
    Write-Host 'Database was NOT imported, dropped, truncated, or modified.' -ForegroundColor Green
    Write-Host 'Existing uploads were preserved.' -ForegroundColor Green
    Write-Host "Permanent QR key is outside the public web folder: $QrKeyPath. Back it up securely and never regenerate it." -ForegroundColor Yellow
    Write-Host 'Next: confirm Apache and MySQL are running, then open http://localhost/rotc/.' -ForegroundColor Yellow
}
catch {
    if (Test-Path -LiteralPath $Stage) { Remove-Item -LiteralPath $Stage -Recurse -Force -ErrorAction SilentlyContinue }
    throw
}
