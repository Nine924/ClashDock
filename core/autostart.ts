import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const RUN_VALUE_NAME = '!000_ClashDock';
export const TASK_NAME = '000_ClashDock';
const LEGACY_RUN_NAMES = [
  'electron.app.Electron', 'electron.app.VPN流量计费监控',
  'electron.app.Clash个人版', '!000_Clash个人版'
];
const LEGACY_TASKS = ['000_ClashPersonal'];

export function resolveInstallRoot(): string {
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  if (portable) return path.dirname(portable);
  const exeDir = path.dirname(process.execPath);
  if (path.basename(exeDir).toLowerCase() === 'app') return path.dirname(exeDir);
  return exeDir;
}

export function resolveFastStartupExe(): string {
  const root = resolveInstallRoot();
  const isElectronDev = path.basename(process.execPath).toLowerCase() === 'electron.exe';
  const candidates = [
    process.env.PORTABLE_EXECUTABLE_FILE || '',
    isElectronDev ? '' : process.execPath,
    path.join(root, 'app', 'ClashDock.exe'),
    path.join(root, 'ClashDock.exe'),
    process.execPath
  ];
  return candidates.find(p => p && fs.existsSync(p)) || process.execPath;
}

export function applyTopPriorityAutoStart(enabled: boolean): string {
  const exePath = resolveFastStartupExe();
  const esc = (s: string) => s.replace(/'/g, "''");
  const removeLegacy = LEGACY_RUN_NAMES
    .map(n => `Remove-ItemProperty -Path $rk -Name '${esc(n)}' -ErrorAction SilentlyContinue`)
    .join('; ');
  const removeOldTasks = LEGACY_TASKS.map(t => `schtasks /Delete /TN '${esc(t)}' /F 2>$null | Out-Null`).join('; ');
  const action = enabled
    ? `Set-ItemProperty -Path $rk -Name '${esc(RUN_VALUE_NAME)}' -Value '"${esc(exePath)}" --autostart'; ${removeOldTasks}`
    : `Remove-ItemProperty -Path $rk -Name '${esc(RUN_VALUE_NAME)}' -ErrorAction SilentlyContinue; ${removeOldTasks}; schtasks /Delete /TN '${esc(TASK_NAME)}' /F 2>$null | Out-Null`;
  const ps = `$rk='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; ${removeLegacy}; ${action}`;
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true, timeout: 6000 });
  } catch { /* ignore */ }
  return exePath;
}

export function launchUacTopPriorityBoost(): boolean {
  const root = resolveInstallRoot();
  const resPath = (process as any).resourcesPath || '';
  const script = [
    path.join(resPath, 'scripts', 'install-top-priority-startup.ps1'),
    path.join(resPath, 'install-top-priority-startup.ps1'),
    path.join(root, 'scripts', 'install-top-priority-startup.ps1')
  ].find(p => p && fs.existsSync(p));
  const exePath = resolveFastStartupExe();
  let targetScript = script;
  if (!targetScript) {
    targetScript = path.join(os.tmpdir(), 'clashdock-top-startup.ps1');
    const body = `param([string]$ExePath)\nschtasks /Delete /TN '000_ClashPersonal' /F 2>$null | Out-Null\n$a=New-ScheduledTaskAction -Execute $ExePath -Argument '--autostart' -WorkingDirectory (Split-Path $ExePath -Parent)\n$t=New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME\n$s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -Priority 4 -MultipleInstances IgnoreNew\n$p=New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\\$env:USERNAME" -LogonType Interactive -RunLevel Limited\nRegister-ScheduledTask -TaskName '${TASK_NAME}' -Description 'ClashDock Top-Priority Startup' -Action $a -Trigger $t -Settings $s -Principal $p -Force | Out-Null\n`;
    try { fs.writeFileSync(targetScript, body, 'utf8'); } catch { return false; }
  }
  const arg = `-NoProfile -ExecutionPolicy Bypass -File "${targetScript}" -ExePath "${exePath}"`;
  const ps = `Start-Process powershell.exe -Verb RunAs -ArgumentList '${arg.replace(/'/g, "''")}'`;
  spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return true;
}
