import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { logDiag } from './diag-log';
import { findClashVergeDir } from './parser';
import { getDataDir } from './store';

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

function hardenMihomoConfig(clashDir: string, cfgPath: string): void {
  try {
    const vergePath = path.join(clashDir, 'verge.yaml');
    const vergeRaw = fs.existsSync(vergePath) ? fs.readFileSync(vergePath, 'utf8') : '';
    const pm = vergeRaw.match(/^verge_mixed_port\s*:\s*(\d+)/m);
    const wantedPort = pm ? Number(pm[1]) : 7897;
    const raw = fs.readFileSync(cfgPath, 'utf8');
    let next = raw;
    const changed: string[] = [];
    const setTop = (key: string, val: string, shouldReplace: (cur: string) => boolean) => {
      const re = new RegExp(`^(${key})\\s*:\\s*(.+)$`, 'm');
      const m = next.match(re);
      if (m) {
        if (shouldReplace(m[2].trim())) {
          next = next.replace(re, `${key}: ${val}`);
          changed.push(`${key}=${val}`);
        }
      } else {
        const anchor = next.match(/^mixed-port\s*:.*$/m);
        next = anchor ? next.replace(anchor[0], `${anchor[0]}\n${key}: ${val}`) : `${key}: ${val}\n${next}`;
        changed.push(`+${key}=${val}`);
      }
    };
    if (Number.isFinite(wantedPort) && wantedPort > 0) {
      setTop('mixed-port', String(wantedPort), cur => Number(cur) !== wantedPort);
    }
    setTop('keep-alive-idle', '15', cur => Number(cur) <= 0 || Number(cur) > 30);
    setTop('keep-alive-interval', '15', cur => Number(cur) <= 0 || Number(cur) > 30);
    setTop('disable-keep-alive', 'false', cur => cur.toLowerCase() === 'true');
    setTop('tcp-concurrent', 'true', cur => cur.toLowerCase() !== 'true');
    if (/^\s+ipv6\s*:\s*false\b/m.test(next)) {
      setTop('ipv6', 'false', cur => cur.toLowerCase() === 'true');
    }
    if (changed.length > 0 && next !== raw) {
      const tmp = `${cfgPath}.tmp`;
      fs.writeFileSync(tmp, next, 'utf8');
      fs.renameSync(tmp, cfgPath);
      logDiag('kernel', 'hardened clash-verge.yaml for long-lived connections', { changed });
    }
  } catch (e: any) {
    logDiag('kernel', 'hardenMihomoConfig failed', { err: e?.message || String(e) });
  }
}

function pidFilePath(): string {
  return path.join(getDataDir(), 'mihomo.pid');
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === 'EPERM'; }
}

function isMihomoProcess(pid: number): boolean {
  if (!isPidAlive(pid)) return false;
  try {
    const out = execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
      encoding: 'utf8', timeout: 1500, windowsHide: true
    });
    return /mihomo/i.test(out);
  } catch { return hasActiveMihomoPipe(); }
}

function readSavedPid(): number | null {
  try {
    const raw = fs.readFileSync(pidFilePath(), 'utf8');
    const j = JSON.parse(raw);
    return Number.isInteger(j?.pid) && j.pid > 0 ? j.pid : null;
  } catch { return null; }
}

function writeSavedPid(pid: number, bin: string): void {
  try { fs.writeFileSync(pidFilePath(), JSON.stringify({ pid, bin, startedAt: Date.now() }), 'utf8'); } catch { /* ignore */ }
}

function clearSavedPid(): void {
  try { fs.unlinkSync(pidFilePath()); } catch { /* ignore */ }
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
  private managedPid: number | null = null;
  private startedAt = 0;
  private lastError: string | null = null;

  getPid(): number | null { return this.managedPid; }

  adopt(): boolean {
    if (this.managedPid && isPidAlive(this.managedPid)) return true;
    const saved = readSavedPid();
    if (saved && isMihomoProcess(saved)) {
      this.managedPid = saved;
      this.startedAt = 0;
      this.lastError = null;
      return true;
    }
    if (saved && !isPidAlive(saved)) clearSavedPid();
    return false;
  }

  isRunning(): boolean {
    if (!this.managedPid) return false;
    if (!isPidAlive(this.managedPid)) {
      this.managedPid = null;
      clearSavedPid();
      return false;
    }
    if (this.startedAt > 0 && Date.now() - this.startedAt > 5000 && !hasActiveMihomoPipe()) {
      this.managedPid = null;
      clearSavedPid();
      return false;
    }
    return true;
  }

  getLastError(): string | null { return this.lastError; }

  start(customBinPath?: string): boolean {
    if (this.adopt()) return true;
    if (hasActiveMihomoPipe()) { this.lastError = null; return false; }
    const bin = locateMihomoBinary(customBinPath);
    const clashDir = findClashVergeDir();
    if (!bin || !clashDir) {
      this.lastError = !bin ? '未找到 verge-mihomo.exe 内核' : '未找到 Clash Verge 配置目录';
      return false;
    }
    const cfgPath = path.join(clashDir, 'clash-verge.yaml');
    if (!fs.existsSync(cfgPath)) { this.lastError = '未找到 clash-verge.yaml'; return false; }
    hardenMihomoConfig(clashDir, cfgPath);
    let logFd: number | null = null;
    try {
      this.lastError = null;
      const rawLog = path.join(getDataDir(), 'mihomo-raw.log');
      try { if (fs.existsSync(rawLog) && fs.statSync(rawLog).size > 2 * 1024 * 1024) fs.truncateSync(rawLog, 0); } catch { /* ignore */ }
      logFd = fs.openSync(rawLog, 'a');
      const child = spawn(bin, ['-d', clashDir, '-f', cfgPath], {
        cwd: clashDir, detached: true, stdio: ['ignore', logFd, logFd], windowsHide: true
      });
      try { fs.closeSync(logFd); logFd = null; } catch { /* ignore */ }
      if (!child.pid) throw new Error('内核进程未分配 PID');
      const pid = child.pid;
      this.managedPid = pid;
      this.startedAt = Date.now();
      writeSavedPid(pid, bin);
      child.unref();
      logDiag('kernel', 'spawned detached standalone mihomo', { pid, bin });
      child.on('exit', (code, signal) => {
        logDiag('kernel', 'mihomo exited', { pid, code, signal });
        if (this.managedPid === pid) { this.managedPid = null; clearSavedPid(); }
      });
      child.on('error', (err) => {
        this.lastError = err.message;
        logDiag('kernel', 'mihomo spawn error', { pid, err: err.message });
        if (this.managedPid === pid) { this.managedPid = null; clearSavedPid(); }
      });
      return true;
    } catch (e: any) {
      if (logFd !== null) { try { fs.closeSync(logFd); } catch { /* ignore */ } }
      this.lastError = e?.message || '内核启动失败';
      logDiag('kernel', 'mihomo start exception', { err: this.lastError });
      return false;
    }
  }

  stop(reason = 'shutdown'): void {
    const pid = this.managedPid || readSavedPid();
    this.managedPid = null;
    clearSavedPid();
    if (pid && isMihomoProcess(pid)) {
      logDiag('kernel', 'stopping standalone mihomo', { pid, reason });
      try { process.kill(pid); } catch { /* ignore */ }
    }
  }
}
