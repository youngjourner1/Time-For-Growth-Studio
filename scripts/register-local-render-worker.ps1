$ErrorActionPreference = "Stop"

$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$envFile = Join-Path $repositoryRoot ".env"
$taskName = "TimeForGrowthRenderWorker"

if (!(Test-Path -LiteralPath $envFile)) {
  throw "The project .env file is required for the local render worker."
}

$node = (Get-Command node.exe -ErrorAction Stop).Source
Get-Command ffmpeg.exe -ErrorAction Stop | Out-Null
Get-Command ffprobe.exe -ErrorAction Stop | Out-Null
& $node "--env-file=$envFile" -e "for (const key of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) if (!process.env[key]) { console.error(key + ' is required'); process.exitCode = 1; }"
if ($LASTEXITCODE -ne 0) {
  throw "The required Supabase worker environment variables are missing from .env."
}

$node = (Get-Command node.exe -ErrorAction Stop).Source
$entryPoint = Join-Path $PSScriptRoot "render-worker.ts"
$arguments = "--env-file=`"$envFile`" --experimental-strip-types `"$entryPoint`""
$action = New-ScheduledTaskAction -Execute $node -Argument $arguments -WorkingDirectory $repositoryRoot
$account = "$env:USERDOMAIN\$env:USERNAME"
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $account
$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited

Register-ScheduledTask `
  -TaskName $taskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Principal $principal `
  -Description "Runs the local durable video render worker while this user is signed in." `
  -Force | Out-Null

Start-ScheduledTask -TaskName $taskName
Write-Output "Registered and started scheduled task '$taskName' for $account."
