$ErrorActionPreference = 'Stop'
$WebRoot = 'C:\xampp\htdocs\rotc'
$Uploads = Join-Path $WebRoot 'uploads'
$QrKey = 'C:\xampp\rotc-private\cadet-qr.key'
$BackupRoot = 'C:\xampp\rotc-private\file-backups'
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$Work = Join-Path $env:TEMP "adssu-rotc-files-$Stamp"
$Output = Join-Path $BackupRoot "ADSSU-ROTC-FILES-$Stamp.zip"
if (-not (Test-Path -LiteralPath $QrKey)) { throw "Permanent QR key not found: $QrKey. Do not generate a replacement." }
New-Item -ItemType Directory -Path $BackupRoot -Force | Out-Null
New-Item -ItemType Directory -Path $Work -Force | Out-Null
try {
    if (Test-Path -LiteralPath $Uploads) {
        Copy-Item -LiteralPath $Uploads -Destination (Join-Path $Work 'uploads') -Recurse -Force
    } else {
        New-Item -ItemType Directory -Path (Join-Path $Work 'uploads') -Force | Out-Null
    }
    Copy-Item -LiteralPath $QrKey -Destination (Join-Path $Work 'cadet-qr.key') -Force
    Compress-Archive -Path (Join-Path $Work '*') -DestinationPath $Output -CompressionLevel Optimal
    Write-Host "Protected files backup created: $Output" -ForegroundColor Green
    Write-Host 'This archive contains private cadet photos and the permanent QR signing key. Store it securely.' -ForegroundColor Yellow
} finally {
    if (Test-Path -LiteralPath $Work) { Remove-Item -LiteralPath $Work -Recurse -Force }
}
