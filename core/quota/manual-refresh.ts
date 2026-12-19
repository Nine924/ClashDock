import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import type { AiQuotaPool } from '../../shared/types';
import { extractUserIdentity, parseQuotaPools, type ParsedUserIdentity } from './parser';

export interface ManualCredEntry {
  email?: string;
  accessToken?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  expiryMs?: number;
}

export class ManualCredVault {
  private readonly filePath: string;
  private readonly key: Buffer;

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, 'quota_manual_vault.enc');
    const seed = `${os.userInfo().username}@${os.hostname()}:${dataDir}:ag-quota-v1`;
    this.key = crypto.scryptSync(seed, 'clash-personal-quota-salt', 32);
  }

  private readAll(): Record<string, ManualCredEntry> {
    if (!fs.existsSync(this.filePath)) return {};
    try {
      const raw = fs.readFileSync(this.filePath);
      if (raw.length < 29) return {};
      const iv = raw.subarray(0, 12);
      const tag = raw.subarray(12, 28);
      const enc = raw.subarray(28);
      const dec = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
      dec.setAuthTag(tag);
      const text = Buffer.concat([dec.update(enc), dec.final()]).toString('utf8');
      return JSON.parse(text) || {};
    } catch { return {}; }
  }

  private writeAll(map: Record<string, ManualCredEntry>): void {
    const iv = crypto.randomBytes(12);
    const enc = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const buf = Buffer.concat([enc.update(JSON.stringify(map), 'utf8'), enc.final()]);
    const tag = enc.getAuthTag();
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, Buffer.concat([iv, tag, buf]), { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  has(email: string): boolean {
    return Boolean(this.readAll()[email.toLowerCase()]);
  }

  listEmails(): string[] {
    return Object.keys(this.readAll());
  }

  bind(email: string, rawJson: string): ManualCredEntry {
    const obj = JSON.parse(rawJson);
    const tok = obj?.token && typeof obj.token === 'object' ? obj.token : obj;
    const entry: ManualCredEntry = {
      email: String(email || obj?.email || '').trim().toLowerCase(),
      accessToken: String(tok?.access_token || tok?.accessToken || '').trim() || undefined,
      refreshToken: String(tok?.refresh_token || tok?.refreshToken || '').trim() || undefined,
      clientId: String(tok?.client_id || tok?.clientId || obj?.client_id || '').trim() || undefined,
      clientSecret: String(tok?.client_secret || tok?.clientSecret || obj?.client_secret || '').trim() || undefined,
      expiryMs: Number(tok?.expiry_date || tok?.expiry || 0) || undefined
    };
    if (!entry.accessToken && !entry.refreshToken) {
      throw new Error('JSON 中缺少 access_token 或 refresh_token');
    }
    const target = (entry.email || email).trim().toLowerCase();
    if (!target) throw new Error('请指定账号邮箱或在 JSON 中包含 email 字段');
    const map = this.readAll();
    map[target] = { ...entry, email: target };
    this.writeAll(map);
    return map[target];
  }

  unbind(email: string): void {
    const map = this.readAll();
    delete map[email.toLowerCase()];
    this.writeAll(map);
  }

  get(email: string): ManualCredEntry | null {
    return this.readAll()[email.toLowerCase()] || null;
  }
}

function httpsJsonViaProxy(urlStr: string, opts: { method?: string; headers?: Record<string, string>; body?: string; proxyPort?: number; timeoutMs?: number }): Promise<any> {
  const u = new URL(urlStr);
  const timeoutMs = opts.timeoutMs ?? 8000;
  const doReq = (socket?: tls.TLSSocket) => new Promise<any>((resolve, reject) => {
    const req = https.request({
      hostname: u.hostname,
      port: Number(u.port) || 443,
      path: u.pathname + u.search,
      method: opts.method || 'POST',
      headers: opts.headers,
      timeout: timeoutMs,
      ...(socket ? { createConnection: () => socket } : {})
    }, res => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`HTTP ${res.statusCode || 0}: ${raw.slice(0, 120)}`));
        }
        try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });

  if (!opts.proxyPort) return doReq();
  return new Promise((resolve, reject) => {
    const cReq = http.request({ host: '127.0.0.1', port: opts.proxyPort, method: 'CONNECT', path: `${u.hostname}:443`, timeout: 4000 });
    cReq.on('connect', (res, sock) => {
      if (res.statusCode !== 200) { sock.destroy(); return doReq().then(resolve, reject); }
      const tlsSock = tls.connect({ socket: sock, servername: u.hostname });
      doReq(tlsSock).then(resolve, reject);
    });
    cReq.on('timeout', () => { cReq.destroy(); doReq().then(resolve, reject); });
    cReq.on('error', () => doReq().then(resolve, reject));
    cReq.end();
  });
}

export async function manualRefreshWithVault(
  vault: ManualCredVault,
  email: string,
  proxyPort?: number
): Promise<{ identity: ParsedUserIdentity; pools: AiQuotaPool[] }> {
  const entry = vault.get(email);
  if (!entry) throw new Error('该账号尚未绑定独立手动刷新凭据');
  let accessToken = entry.accessToken || '';
  const needRefresh = !accessToken || (entry.expiryMs && entry.expiryMs < Date.now() + 60_000);
  if (needRefresh && entry.refreshToken && entry.clientId) {
    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: entry.refreshToken,
      client_id: entry.clientId,
      ...(entry.clientSecret ? { client_secret: entry.clientSecret } : {})
    }).toString();
    const tok = await httpsJsonViaProxy('https://oauth2.googleapis.com/token', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': String(Buffer.byteLength(form)) },
      body: form,
      proxyPort
    });
    if (!tok?.access_token) throw new Error('刷新 access_token 失败');
    accessToken = String(tok.access_token);
    vault.bind(email, JSON.stringify({ ...entry, access_token: accessToken, expiry_date: Date.now() + (Number(tok.expires_in) || 3600) * 1000 }));
  }
  if (!accessToken) throw new Error('缺少可用 access_token（如需自动续期请在 JSON 中包含 client_id 与 refresh_token）');

  const hdrs = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };
  const base = 'https://cloudcode-pa.googleapis.com/v1internal';
  const setup = await httpsJsonViaProxy(`${base}:loadCodeAssist`, { headers: hdrs, body: JSON.stringify({ metadata: { ideType: 'ANTIGRAVITY' } }), proxyPort }).catch(() => ({}));
  const project = setup?.cloudaicompanionProject ? { project: setup.cloudaicompanionProject } : {};
  const summary = await httpsJsonViaProxy(`${base}:retrieveUserQuotaSummary`, { headers: hdrs, body: JSON.stringify(project), proxyPort }).catch(() => null);
  const fallback = summary ? null : await httpsJsonViaProxy(`${base}:fetchAvailableModels`, { headers: hdrs, body: JSON.stringify(project), proxyPort }).catch(() => null);
  const pools = parseQuotaPools(summary || fallback, setup, Date.now());
  if (!pools.length) throw new Error('未获取到有效配额数据（可能凭据已失效或受限于服务端策略）');
  const id = extractUserIdentity(setup);
  return { identity: { ...id, email: (id.email || email).toLowerCase() }, pools };
}
