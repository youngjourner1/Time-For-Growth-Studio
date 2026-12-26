param(
  [string]$Version = "v1.0.0"
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

$OutRoot = Join-Path $Root "dist-release"
$StageDir = Join-Path $OutRoot "Time-For-Growth-Studio-Desktop-$Version-win-x64"
$ZipPath = "$StageDir.zip"

if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

Write-Host "Publishing Windows Desktop Host ($Version)..." -ForegroundColor Cyan
dotnet publish (Join-Path $Root "desktop-host\desktop-host.csproj") -c Release -r win-x64 --self-contained false -o (Join-Path $StageDir "desktop-host")

Copy-Item (Join-Path $Root "Start-TimeForGrowth-Studio.bat") -Destination $StageDir
New-Item -ItemType Directory -Force -Path (Join-Path $StageDir "scripts") | Out-Null
Copy-Item (Join-Path $Root "scripts\start-desktop-host.ps1") -Destination (Join-Path $StageDir "scripts")
Copy-Item (Join-Path $Root ".env.example") -Destination $StageDir
Copy-Item (Join-Path $Root "README.md") -Destination $StageDir

$Note = @"
Time-For-Growth-Studio Desktop Host $Version (win-x64)
======================================================
1. Copy .env.example to .env and fill in your Supabase keys.
2. Double-click Start-TimeForGrowth-Studio.bat.
3. Open Settings -> System Check and click "Check My Computer"
   to verify FFmpeg, Edge-TTS, Kokoro, Skia, and Cloudflare Tunnel.
"@
Set-Content -Path (Join-Path $StageDir "QUICKSTART.txt") -Value $Note -Encoding UTF8

Compress-Archive -Path "$StageDir\*" -DestinationPath $ZipPath -Force
Write-Host "Created release archive: $ZipPath" -ForegroundColor Green
