# Downloads and extracts the raylib 5.5 prebuilt Windows binaries into vendor/
# Run from the c_version/ folder:  powershell -ExecutionPolicy Bypass -File tools\get_raylib.ps1
# Pure ASCII on purpose (PowerShell 5.1 without BOM mangles non-ASCII).

$ErrorActionPreference = "Stop"

$Version  = "5.5"
$DirName  = "raylib-$Version`_win64_mingw-w64"
$ZipUrl   = "https://github.com/raysan5/raylib/releases/download/$Version/$DirName.zip"
$Vendor   = Join-Path $PSScriptRoot "..\vendor"
$ZipPath  = Join-Path $Vendor "$DirName.zip"
$DestDir  = Join-Path $Vendor $DirName

New-Item -ItemType Directory -Force -Path $Vendor | Out-Null

if (Test-Path (Join-Path $DestDir "include\raylib.h")) {
    Write-Host "raylib $Version already present at $DestDir"
    exit 0
}

Write-Host "Downloading $ZipUrl"
Invoke-WebRequest -Uri $ZipUrl -OutFile $ZipPath -UseBasicParsing

Write-Host "Extracting to $Vendor"
Expand-Archive -Path $ZipPath -DestinationPath $Vendor -Force
Remove-Item $ZipPath

Write-Host "Done. raylib $Version ready at $DestDir"