param(
  [string]$ExePath = '',
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if (-not $ExePath -or -not (Test-Path $ExePath)) {
  $candidates = @(
    (Join-Path $root 'ClashDock.exe'),
    (Join-Path $root 'app\ClashDock.exe'),
    (Join-Path (Split-Path $root -Parent) 'ClashDock.exe')
  )
  $ExePath = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $ExePath -or -not (Test-Path $ExePath)) {
  Write-Host "[失败] 未找到程序: $ExePath" -ForegroundColor Red
  pause
  exit 1
}
$taskName = '000_ClashDock'
Unregister-ScheduledTask -TaskName '000_ClashPersonal' -Confirm:$false -ErrorAction SilentlyContinue | Out-Null
$action = New-ScheduledTaskAction -Execute $ExePath -Argument '--autostart' -WorkingDirectory (Split-Path $ExePath -Parent)
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -Priority 4 -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
if ($DryRun) {
  [pscustomobject]@{ ok=$true; taskName=$taskName; exe=$action.Execute; args=$action.Arguments; priority=$settings.Priority; user=$principal.UserId } | ConvertTo-Json -Compress
  exit 0
}
try {
  Register-ScheduledTask -TaskName $taskName -Description 'ClashDock 最高优先级开机自启' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
  $check = Get-ScheduledTask -TaskName $taskName
  Write-Host ""
  Write-Host "[成功] 已注册最高优先级开机任务: $($check.TaskName)" -ForegroundColor Green
  Write-Host "       启动程序: $($check.Actions[0].Execute) $($check.Actions[0].Arguments)" -ForegroundColor Cyan
  Write-Host "       触发方式: 用户登录即触发 (Priority $($check.Settings.Priority))" -ForegroundColor Cyan
  Write-Host ""
  Start-Sleep -Seconds 3
} catch {
  Write-Host "[失败] $($_.Exception.Message)" -ForegroundColor Red
  pause
  exit 1
}
