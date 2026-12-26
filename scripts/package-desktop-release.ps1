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

$ServerEntry = Join-Path $Root ".output\server\index.mjs"
if (-not (Test-Path $ServerEntry)) {
  Write-Host "Building production web/MCP server bundle..." -ForegroundColor Cyan
  $env:NITRO_PRESET = "node-server"
  $env:CI = "true"
  node ./node_modules/vite/bin/vite.js build --logLevel info
  if ($LASTEXITCODE -ne 0) { throw "Web server build failed with exit code $LASTEXITCODE." }
}

Copy-Item (Join-Path $Root ".output") -Destination $StageDir -Recurse
foreach ($file in @("Start-TimeForGrowth-Studio.bat", "package.json", "package-lock.json", "tsconfig.json", "vite.config.ts", ".env.example", "README.md")) {
  $srcPath = Join-Path $Root $file
  if (Test-Path $srcPath) {
    Copy-Item $srcPath -Destination $StageDir
  }
}
foreach ($dir in @("scripts", "src", "public", "drizzle")) {
  $srcDir = Join-Path $Root $dir
  if (Test-Path $srcDir) {
    Copy-Item $srcDir -Destination $StageDir -Recurse
  }
}

$Note = @"
Time-For-Growth-Studio Desktop Host $Version (win-x64)
======================================================
1. Copy .env.example to .env and fill in your Supabase keys.
2. Double-click Start-TimeForGrowth-Studio.bat.
   (No npm install needed - the pre-built .output server bundle is included!)
3. Open Settings -> System Check and click "Check My Computer"
   to verify FFmpeg, Edge-TTS, Kokoro, Skia, and Cloudflare Tunnel.
"@
Set-Content -Path (Join-Path $StageDir "QUICKSTART.txt") -Value $Note -Encoding UTF8

Compress-Archive -Path "$StageDir\*" -DestinationPath $ZipPath -Force
Write-Host "Created release archive: $ZipPath" -ForegroundColor Green
