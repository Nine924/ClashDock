import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(process.cwd());
const fastExe = path.join(root, 'app', 'ClashDock.exe');
const portableExe = path.join(root, 'ClashDock.exe');
const targetExe = fs.existsSync(fastExe) ? fastExe : portableExe;
const iconPath = path.join(root, 'assets', 'icon.ico');
const desktopDir = path.join(os.homedir(), 'Desktop');
for (const legacy of ['VPN流量计费监控.lnk', 'Clash个人版.lnk']) {
  const oldLnk = path.join(desktopDir, legacy);
  if (fs.existsSync(oldLnk)) { try { fs.unlinkSync(oldLnk); } catch {} }
}
const desktopLnk = path.join(desktopDir, 'ClashDock.lnk');

const ps = `
$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut('${desktopLnk.replace(/'/g, "''")}')
$sc.TargetPath = '${targetExe.replace(/'/g, "''")}'
$sc.WorkingDirectory = '${path.dirname(targetExe).replace(/'/g, "''")}'
$sc.IconLocation = '${iconPath.replace(/'/g, "''")},0'
$sc.Description = 'ClashDock · 液态玻璃灵动岛代理与实时计费悬浮坞'
$sc.Save()
`;
execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'inherit' });
console.log('Created desktop shortcut:', desktopLnk, '->', targetExe);
