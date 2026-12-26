param(
  [int]$Port = 8080,
  [switch]$WithTunnel,
  [switch]$CheckOnly,
  [switch]$NoShortcut
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

Write-Host "=== Time-For-Growth-Studio Desktop Host ===" -ForegroundColor Cyan

# 0. Auto-install Desktop & Start Menu shortcuts (unless -CheckOnly or -NoShortcut)
if (-not $CheckOnly -and -not $NoShortcut) {
  try {
    $BatPath = Join-Path $Root "Start-TimeForGrowth-Studio.bat"
    if (Test-Path $BatPath) {
      $WshShell = New-Object -ComObject WScript.Shell
      $ShortcutTargets = @(
        (Join-Path ([Environment]::GetFolderPath("Desktop")) "Time-For-Growth-Studio.lnk"),
        (Join-Path ([Environment]::GetFolderPath("Programs")) "Time-For-Growth-Studio.lnk")
      )
      foreach ($LnkPath in $ShortcutTargets) {
        $Sc = $WshShell.CreateShortcut($LnkPath)
        $Sc.TargetPath = $BatPath
        $Sc.WorkingDirectory = "$Root"
        $Sc.Description = "Launch Time-For-Growth-Studio Desktop Host"
        $Sc.Save()
      }
      Write-Host "Shortcuts:   OK (Desktop & Start Menu installed)"
    }
  } catch {
    Write-Host "Shortcuts:   Skipped ($($_.Exception.Message))" -ForegroundColor Yellow
  }
}

# 1. Auto-check required tools
$nodeOk = [bool](Get-Command node -ErrorAction SilentlyContinue)
$ffmpegOk = [bool](Get-Command ffmpeg -ErrorAction SilentlyContinue)
$cfOk = [bool](Get-Command cloudflared -ErrorAction SilentlyContinue)
$dotnetOk = [bool](Get-Command dotnet -ErrorAction SilentlyContinue)
$envOk = Test-Path (Join-Path $Root ".env")

Write-Host ("Node.js:     {0}" -f ($(if ($nodeOk) { "OK ($(node -v))" } else { "MISSING" })))
Write-Host ("FFmpeg:      {0}" -f ($(if ($ffmpegOk) { "OK" } else { "MISSING (winget install --id Gyan.FFmpeg)" })))
Write-Host ("cloudflared: {0}" -f ($(if ($cfOk) { "OK" } else { "Optional (winget install --id Cloudflare.cloudflared)" })))
Write-Host (".NET SDK:    {0}" -f ($(if ($dotnetOk) { "OK" } else { "Optional (browser fallback used)" })))
Write-Host (".env file:   {0}" -f ($(if ($envOk) { "OK" } else { "MISSING" })))

if ($CheckOnly) {
  exit 0
}

if (-not $nodeOk) {
  Write-Host "Node.js 22+ is required. Install it from https://nodejs.org/" -ForegroundColor Red
  exit 1
}

if (-not $envOk -and (Test-Path (Join-Path $Root ".env.example"))) {
  Copy-Item (Join-Path $Root ".env.example") (Join-Path $Root ".env")
  Write-Host "Created .env from .env.example. Fill in your Supabase keys before signing in." -ForegroundColor Yellow
}

$ServerEntry = Join-Path $Root ".output\server\index.mjs"
$HasPackageJson = Test-Path (Join-Path $Root "package.json")

if (-not (Test-Path $ServerEntry)) {
  if (-not $HasPackageJson) {
    Write-Host "ERROR: Neither .output\server\index.mjs nor package.json was found in $Root." -ForegroundColor Red
    Write-Host "Please download the complete Desktop Host release zip (v1.0.1 or newer) or run this inside the repository folder." -ForegroundColor Yellow
    exit 1
  }
  if (-not (Test-Path (Join-Path $Root "node_modules"))) {
    Write-Host "Installing dependencies (first run)..." -ForegroundColor Yellow
    npm install --no-audit --no-fund
  }
  Write-Host "Building production server bundle (first run)..." -ForegroundColor Yellow
  $env:NITRO_PRESET = "node-server"
  npm run build
} else {
  Write-Host "Server bundle: OK (.output\server\index.mjs ready)"
}

$HubUrl = "http://127.0.0.1:$Port/"
$AlreadyUp = $false
try {
  $null = Invoke-WebRequest -Uri "${HubUrl}api/health" -TimeoutSec 2 -UseBasicParsing
  $AlreadyUp = $true
} catch {}

$ServerProc = $null
$LogDir = Join-Path $Root "logs"
$ServerErrLog = Join-Path $LogDir "desktop-server.err.log"
$ServerOutLog = Join-Path $LogDir "desktop-server.out.log"

if (-not $AlreadyUp) {
  New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
  Write-Host "Starting Time-For-Growth-Studio server on $HubUrl ..." -ForegroundColor Green
  $env:PORT = "$Port"
  $env:HOST = "127.0.0.1"
  $ServerProc = Start-Process -FilePath "node" `
    -ArgumentList @("--env-file=.env", ".output/server/index.mjs") `
    -WorkingDirectory $Root `
    -PassThru `
    -WindowStyle Hidden `
    -RedirectStandardOutput $ServerOutLog `
    -RedirectStandardError $ServerErrLog

  $ServerReady = $false
  for ($i = 0; $i -lt 60; $i++) {
    if ($ServerProc.HasExited) {
      Write-Host "ERROR: Studio server exited unexpectedly (code $($ServerProc.ExitCode))." -ForegroundColor Red
      if (Test-Path $ServerErrLog) { Get-Content $ServerErrLog -Tail 30 }
      exit 1
    }
    Start-Sleep -Milliseconds 500
    try {
      $null = Invoke-WebRequest -Uri "${HubUrl}api/health" -TimeoutSec 2 -UseBasicParsing
      $ServerReady = $true
      break
    } catch {}
  }

  if (-not $ServerReady) {
    Write-Host "ERROR: Timed out waiting for Studio server on $HubUrl." -ForegroundColor Red
    if (Test-Path $ServerErrLog) { Get-Content $ServerErrLog -Tail 30 }
    if (-not $ServerProc.HasExited) { Stop-Process -Id $ServerProc.Id -Force -ErrorAction SilentlyContinue }
    exit 1
  }
  Write-Host "Studio server is healthy on $HubUrl" -ForegroundColor Green
} else {
  Write-Host "Studio server is already running on $HubUrl" -ForegroundColor Green
}

$TunnelProc = $null
if ($WithTunnel -and $cfOk) {
  Write-Host "Starting Cloudflare Tunnel for remote Claude/ChatGPT MCP..." -ForegroundColor Green
  $TunnelProc = Start-Process -FilePath "cloudflared" -ArgumentList @("tunnel", "--url", "http://localhost:$Port") -PassThru
}

# Launch native Windows Desktop Host executable if present, else dotnet run, else default browser
$PublishedExe = Join-Path $Root "desktop-host\desktop-host.exe"
$ReleaseExe = Join-Path $Root "desktop-host\bin\Release\net10.0-windows\win-x64\publish\desktop-host.exe"
$DebugExe = Join-Path $Root "desktop-host\bin\Debug\net10.0-windows\desktop-host.exe"
$CsProj = Join-Path $Root "desktop-host\desktop-host.csproj"

$ExeToRun = $null
if (Test-Path $PublishedExe) { $ExeToRun = $PublishedExe }
elseif (Test-Path $ReleaseExe) { $ExeToRun = $ReleaseExe }
elseif (Test-Path $DebugExe) { $ExeToRun = $DebugExe }

try {
  if ($ExeToRun) {
    Write-Host "Opening Time-For-Growth-Studio Desktop Host..." -ForegroundColor Cyan
    # Use Start-Process -Wait so PowerShell waits for the WinExe GUI window to close
    # before the finally block shuts down the local server.
    Start-Process -FilePath $ExeToRun -ArgumentList @("--url", $HubUrl) -WorkingDirectory $Root -Wait
  } elseif ($dotnetOk -and (Test-Path $CsProj)) {
    dotnet run --project $CsProj -- --url $HubUrl
  } else {
    Write-Host "Opening Studio in default browser: $HubUrl" -ForegroundColor Cyan
    Start-Process $HubUrl
    if ($ServerProc) {
      Write-Host "Press Enter to stop the local Studio server..." -ForegroundColor Yellow
      [void](Read-Host)
    }
  }
} finally {
  if ($TunnelProc -and -not $TunnelProc.HasExited) {
    Stop-Process -Id $TunnelProc.Id -Force -ErrorAction SilentlyContinue
  }
  if ($ServerProc -and -not $ServerProc.HasExited) {
    Stop-Process -Id $ServerProc.Id -Force -ErrorAction SilentlyContinue
  }
}
