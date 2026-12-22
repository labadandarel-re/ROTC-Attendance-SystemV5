$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$Php = 'C:\xampp\php\php.exe'
$Api = 'C:\xampp\htdocs\rotc\api'
$QrKey = 'C:\xampp\rotc-private\cadet-qr.key'
if (-not (Test-Path $Php)) { throw "PHP not found: $Php" }
if (-not (Test-Path (Join-Path $Api 'auth.php'))) { throw "API not found: $Api" }
if (-not (Test-Path (Join-Path $Api 'officers.php'))) { throw 'officers.php is missing.' }
if (-not (Test-Path $QrKey)) { throw 'Permanent QR key is missing. Do not create a new key manually.' }
$keyBytes = [Convert]::FromBase64String((Get-Content -LiteralPath $QrKey -Raw).Trim())
if ($keyBytes.Length -ne 32) { throw 'Permanent QR key is invalid. Restore the original key file from backup.' }

Write-Host 'Checking PHP syntax...' -ForegroundColor Cyan
$files = Get-ChildItem -LiteralPath $Api -Filter '*.php' -File
$failed = @()
foreach ($file in $files) {
    & $Php -l $file.FullName | Out-Host
    if ($LASTEXITCODE -ne 0) { $failed += $file.Name }
}
if ($failed.Count) { throw ('PHP syntax errors: ' + ($failed -join ', ')) }
Write-Host "PHP syntax passed for $($files.Count) API files." -ForegroundColor Green

Write-Host 'Running PHP regression tests...' -ForegroundColor Cyan
$phpTests = Get-ChildItem -LiteralPath (Join-Path $ProjectRoot 'tests') -Filter '*.php' -File
foreach ($test in $phpTests) {
    Write-Host "-- $($test.Name)" -ForegroundColor DarkCyan
    & $Php $test.FullName
    if ($LASTEXITCODE -ne 0) { throw "PHP regression test failed: $($test.Name)" }
}
Write-Host "PHP regression tests passed: $($phpTests.Count)." -ForegroundColor Green

$node = Get-Command 'node.exe' -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js was not found in PATH.' }
$nodeVersion = (& $node.Source -p 'process.versions.node').Trim()
if ([int]($nodeVersion.Split('.')[0]) -lt 26) { throw "Node.js 26 LTS is required for the test runner. Detected $nodeVersion." }
$nodeTests = Get-ChildItem -LiteralPath (Join-Path $ProjectRoot 'source-react\tests') -Filter '*.test.js' -File
if ($nodeTests.Count -gt 0) {
    Write-Host 'Running frontend unit tests...' -ForegroundColor Cyan
    $nodeTestPaths = @($nodeTests | ForEach-Object { $_.FullName })
    & $node.Source --experimental-strip-types --test $nodeTestPaths
    if ($LASTEXITCODE -ne 0) { throw 'Frontend unit tests failed.' }
    Write-Host "Frontend unit tests passed: $($nodeTests.Count)." -ForegroundColor Green
}

Write-Host 'Checking the API health endpoint...' -ForegroundColor Cyan
try {
    $response = Invoke-RestMethod -Uri 'http://localhost/rotc/api/auth.php?action=health' -Method Get -TimeoutSec 10
    if (-not $response.success) { $healthMessage = $response.message; if (-not $healthMessage) { $healthMessage = 'API health endpoint returned success=false.' }; throw $healthMessage }
    Write-Host 'API health check passed. Database connectivity confirmed.' -ForegroundColor Green
}
catch {
    Write-Warning "The PHP API syntax and source tests passed, but the health request failed: $($_.Exception.Message)"
    Write-Warning 'Check that Apache and MySQL are running and that rotc/api/config.php points to your existing database.'
}
Write-Host 'Permanent QR key found outside htdocs. Do not delete or replace it.' -ForegroundColor Green
Write-Host 'Open http://localhost/rotc/ and test camera IN/OUT, import, platoon announcements, and backup/restore in a separate database.' -ForegroundColor Yellow
