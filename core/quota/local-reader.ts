import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { AiQuotaPool } from '../../shared/types';
import { extractUserIdentity, parseQuotaPools, type ParsedUserIdentity } from './parser';

export interface LocalEndpoint {
  proto: 'http' | 'https';
  port: number;
  csrfToken: string;
}

export interface LocalReadResult {
  connected: boolean;
  identity: ParsedUserIdentity | null;
  pools: AiQuotaPool[];
  error: string | null;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === 'EPERM'; }
}

function postLoopbackJson(ep: LocalEndpoint, rpcMethod: string, body: unknown, timeoutMs = 3500): Promise<any> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body ?? {});
    const mod = ep.proto === 'https' ? https : http;
    const req = mod.request(
      {
        hostname: '127.0.0.1',
        port: ep.port,
        path: `/exa.language_server_pb.LanguageServerService/${rpcMethod}`,
        method: 'POST',
        timeout: timeoutMs,
        rejectUnauthorized: false,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...(ep.csrfToken ? { 'x-codeium-csrf-token': ep.csrfToken } : {})
        }
      },
      res => {
        let raw = '';
        res.on('data', chunk => { raw += chunk; });
        res.on('end', () => {
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`HTTP ${res.statusCode || 0}`));
          }
          try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
        });
      }
    );
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

function readHubCandidates(): LocalEndpoint[] {
  const geminiBase = path.join(os.homedir(), '.gemini');
  const dirs = ['antigravity', 'antigravity-desktop', 'antigravity-ide', 'antigravity-cli']
    .map(d => path.join(geminiBase, d, 'daemon'));
  const entries: { mtime: number; eps: LocalEndpoint[] }[] = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!/^hub_.*\.json$/i.test(name)) continue;
      try {
        const full = path.join(dir, name);
        const st = fs.statSync(full);
        const j = JSON.parse(fs.readFileSync(full, 'utf8'));
        const csrfToken = String(j?.csrfToken || j?.csrf_token || '').trim();
        const pid = Number(j?.pid) || 0;
        if (!csrfToken || (pid > 0 && !isPidAlive(pid))) continue;
        const eps: LocalEndpoint[] = [];
        const hp = Number(j?.httpPort || j?.port) || 0;
        const sp = Number(j?.httpsPort) || 0;
        if (hp > 0 && hp <= 65535) eps.push({ proto: 'http', port: hp, csrfToken }, { proto: 'https', port: hp, csrfToken });
        if (sp > 0 && sp <= 65535 && sp !== hp) eps.push({ proto: 'https', port: sp, csrfToken }, { proto: 'http', port: sp, csrfToken });
        if (eps.length) entries.push({ mtime: st.mtimeMs, eps });
      } catch { /* ignore unreadable hub json */ }
    }
  }
  entries.sort((a, b) => b.mtime - a.mtime);
  return entries.flatMap(e => e.eps);
}

function discoverWinProcessCandidates(): Promise<LocalEndpoint[]> {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const ps = [
    '$out = @()',
    '$procs = Get-CimInstance Win32_Process -Filter "Name LIKE \'%language_server%\' OR Name LIKE \'%agy%\'" -ErrorAction SilentlyContinue',
    'foreach ($p in $procs) {',
    '  $cmd = [string]$p.CommandLine',
    '  if ($cmd -match "--csrf[-_]token(?:=|\\s+)[\"\']?([^\\s\"\']+)") {',
    '    $tok = $Matches[1]',
    '    $ports = Get-NetTCPConnection -OwningProcess $p.ProcessId -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalPort -Unique',
    '    foreach ($pt in $ports) { $out += [PSCustomObject]@{ port = [int]$pt; csrfToken = $tok } }',
    '  }',
    '}',
    '$out | ConvertTo-Json -Compress'
  ].join('; ');
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { timeout: 4500, windowsHide: true }, (err, stdout) => {
      if (err || !stdout.trim()) return resolve([]);
      try {
        const parsed = JSON.parse(stdout.trim());
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const eps: LocalEndpoint[] = [];
        for (const row of arr) {
          const port = Number(row?.port);
          const csrfToken = String(row?.csrfToken || '').trim();
          if (port > 0 && port <= 65535 && csrfToken) {
            eps.push({ proto: 'http', port, csrfToken }, { proto: 'https', port, csrfToken });
          }
        }
        resolve(eps);
      } catch { resolve([]); }
    });
  });
}

export class LocalQuotaReader {
  private cached: LocalEndpoint | null = null;
  private lastFallbackAt = 0;

  private async tryEndpoint(ep: LocalEndpoint): Promise<any | null> {
    try {
      const st = await postLoopbackJson(ep, 'GetUserStatus', {}, 2200);
      if (st && (st.userStatus || st.email || st.planStatus)) return st;
    } catch { /* try next */ }
    return null;
  }

  async readActiveQuota(forceRefresh = false): Promise<LocalReadResult> {
    let statusPayload: any = null;
    if (this.cached) {
      statusPayload = await this.tryEndpoint(this.cached);
      if (!statusPayload) this.cached = null;
    }
    if (!this.cached) {
      for (const ep of readHubCandidates()) {
        const st = await this.tryEndpoint(ep);
        if (st) { this.cached = ep; statusPayload = st; break; }
      }
    }
    if (!this.cached && (forceRefresh || Date.now() - this.lastFallbackAt > 30_000)) {
      this.lastFallbackAt = Date.now();
      const fallbacks = await discoverWinProcessCandidates();
      for (const ep of fallbacks) {
        const st = await this.tryEndpoint(ep);
        if (st) { this.cached = ep; statusPayload = st; break; }
      }
    }
    if (!this.cached || !statusPayload) {
      return { connected: false, identity: null, pools: [], error: '未检测到运行中的 Antigravity Desktop' };
    }
    try {
      const summary = await postLoopbackJson(this.cached, 'RetrieveUserQuotaSummary', { forceRefresh }, 5000).catch(() => null);
      const identity = extractUserIdentity(statusPayload);
      const pools = parseQuotaPools(summary, statusPayload, Date.now());
      return { connected: true, identity: identity.email ? identity : null, pools, error: pools.length ? null : '已连接，暂未读取到配额桶' };
    } catch (e: any) {
      return { connected: true, identity: extractUserIdentity(statusPayload), pools: [], error: e?.message || '配额读取失败' };
    }
  }
}
