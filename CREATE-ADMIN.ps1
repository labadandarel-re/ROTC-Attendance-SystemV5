$ErrorActionPreference = 'Stop'
$Php = 'C:\xampp\php\php.exe'
$Script = Join-Path $PSScriptRoot 'scripts\create-admin.php'
if (-not (Test-Path -LiteralPath $Php)) { throw "PHP not found: $Php" }
if (-not (Test-Path -LiteralPath $Script)) { throw "Admin setup script missing: $Script" }
$username = Read-Host 'Choose the first administrator username'
$display = Read-Host 'Administrator display name'
$secure = Read-Host 'Choose a strong administrator password (12+ characters)' -AsSecureString
$pointer = [IntPtr]::Zero
try {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    $env:ROTC_ADMIN_USERNAME = $username
    $env:ROTC_ADMIN_DISPLAY_NAME = $display
    $env:ROTC_ADMIN_PASSWORD = $plain
    & $Php $Script
    if ($LASTEXITCODE -ne 0) { throw "Administrator setup failed with exit code $LASTEXITCODE." }
} finally {
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    Remove-Item Env:ROTC_ADMIN_USERNAME -ErrorAction SilentlyContinue
    Remove-Item Env:ROTC_ADMIN_DISPLAY_NAME -ErrorAction SilentlyContinue
    Remove-Item Env:ROTC_ADMIN_PASSWORD -ErrorAction SilentlyContinue
    $plain = $null
    $secure = $null
}
