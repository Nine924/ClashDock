import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { findClashVergeDir } from './parser';

let cachedRegDirs: string[] | null = null;
function queryInstalledClashDirs(): string[] {
  if (cachedRegDirs !== null) return cachedRegDirs;
  const dirs = new Set<string>();
  const roots = [
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
  ];
  for (const r of roots) {
    try {
      const out = execFileSync('reg.exe', ['query', r, '/s', '/f', 'Clash Verge', '/d'], {
        encoding: 'utf8', timeout: 2500, windowsHide: true
      });
      for (const line of out.split(/\r?\n/)) {
        const m = line.match(/REG_(?:EXPAND_)?SZ\s+(.+)$/i);
        if (!m) continue;
        const val = m[1].trim().replace(/^"|"$/g, '').replace(/,\d+$/, '');
        const dir = val.toLowerCase().endsWith('.exe') ? path.dirname(val) : val;
        if (dir && fs.existsSync(dir)) dirs.add(dir);
      }
    } catch { /* ignore */ }
  }
  cachedRegDirs = [...dirs];
  return cachedRegDirs;
}

function hasActiveMihomoPipe(): boolean {
  try {
    return fs.readdirSync('\\\\.\\pipe\\').some(p => /verge-mihomo|mihomo/i.test(p));
  } catch { return false; }
}

function normalizeMixedPortIfDrifted(clashDir: string, cfgPath: string): void {
  try {
    const vergePath = path.join(clashDir, 'verge.yaml');
    const vergeRaw = fs.existsSync(vergePath) ? fs.readFileSync(vergePath, 'utf8') : '';
    const pm = vergeRaw.match(/^verge_mixed_port\s*:\s*(\d+)/m);
    const wanted = pm ? Number(pm[1]) : 7897;
    if (!Number.isFinite(wanted) || wanted <= 0) return;
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const cm = raw.match(/^mixed-port\s*:\s*(\d+)/m);
    if (cm && Number(cm[1]) !== wanted) {
      const next = raw.replace(/^mixed-port\s*:\s*\d+/m, `mixed-port: ${wanted}`);
      const tmp = `${cfgPath}.tmp`;
      fs.writeFileSync(tmp, next, 'utf8');
      fs.renameSync(tmp, cfgPath);
    }
  } catch { /* ignore */ }
}

export function locateMihomoBinary(customPath?: string): string | null {
  const bins = ['verge-mihomo.exe', 'verge-mihomo-alpha.exe', 'mihomo.exe'];
  const dirs: string[] = [];
  if (customPath && customPath.trim()) {
    const p = customPath.trim().replace(/^"|"$/g, '');
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    if (fs.existsSync(p)) dirs.push(p);
  }
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  dirs.push(
    path.join(pf, 'Clash Verge'),
    path.join(pf, 'Clash Verge Rev'),
    path.join(pf86, 'Clash Verge'),
    path.join(local, 'Clash Verge'),
    path.join(local, 'Programs', 'Clash Verge'),
    path.join(local, 'Programs', 'Clash Verge Rev'),
    ...['C:', 'D:', 'E:', 'F:'].flatMap(d => [`${d}\\Clash Verge`, `${d}\\Clash Verge Rev`]),
    ...queryInstalledClashDirs(),
    ...(process.env.PATH || '').split(path.delimiter)
  );
  for (const dir of dirs) {
    if (!dir) continue;
    for (const b of bins) {
      const full = path.join(dir, b);
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

export class ManagedKernel {
  private child: ChildProcess | null = null;
  private lastError: string | null = null;

  isRunning(): boolean {
    return this.child !== null && !this.child.killed && this.child.exitCode === null;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  start(customBinPath?: string): boolean {
    if (this.isRunning()) return true;
    if (hasActiveMihomoPipe()) {
      this.lastError = null;
      return false;
    }
    const bin = locateMihomoBinary(customBinPath);
    const clashDir = findClashVergeDir();
    if (!bin || !clashDir) {
      this.lastError = !bin ? '未找到 verge-mihomo.exe 内核' : '未找到 Clash Verge 配置目录';
      return false;
    }
    const cfgPath = path.join(clashDir, 'clash-verge.yaml');
    if (!fs.existsSync(cfgPath)) {
      this.lastError = '未找到 clash-verge.yaml';
      return false;
    }
    normalizeMixedPortIfDrifted(clashDir, cfgPath);
    try {
      this.lastError = null;
      this.child = spawn(bin, ['-d', clashDir, '-f', cfgPath], {
        cwd: clashDir,
        stdio: 'ignore',
        windowsHide: true
      });
      this.child.on('exit', () => { this.child = null; });
      this.child.on('error', (err) => { this.lastError = err.message; this.child = null; });
      return true;
    } catch (e: any) {
      this.lastError = e?.message || '内核启动失败';
      return false;
    }
  }

  stop(): void {
    if (this.child && !this.child.killed) {
      try { this.child.kill(); } catch { /* ignore */ }
    }
    this.child = null;
  }
}
