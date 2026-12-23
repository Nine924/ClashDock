import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ParsedCodexApiConfig {
  configured: boolean;
  providerId: string;
  providerName: string;
  baseUrl: string;
  origin: string;
  activeModel: string;
  envKeyName: string;
  requiresOpenaiAuth: boolean;
  authApiKey: string;
}

export class CodexApiVault {
  private readonly filePath: string;
  private readonly key: Buffer;
  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, 'codex_api_vault.enc');
    this.key = crypto.scryptSync(`${os.userInfo().username}@${os.hostname()}:${dataDir}:codex-api-v1`, 'clashdock-codex-api-salt', 32);
  }
  private readAll(): Record<string, string> {
    if (!fs.existsSync(this.filePath)) return {};
    try {
      const raw = fs.readFileSync(this.filePath);
      if (raw.length < 29) return {};
      const dec = crypto.createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
      dec.setAuthTag(raw.subarray(12, 28));
      return JSON.parse(Buffer.concat([dec.update(raw.subarray(28)), dec.final()]).toString('utf8')) || {};
    } catch { return {}; }
  }
  private writeAll(map: Record<string, string>): void {
    const iv = crypto.randomBytes(12);
    const enc = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const buf = Buffer.concat([enc.update(JSON.stringify(map), 'utf8'), enc.final()]);
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, Buffer.concat([iv, enc.getAuthTag(), buf]), { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }
  get(providerId: string): string { return (this.readAll()[providerId || 'default'] || '').trim(); }
  set(providerId: string, apiKey: string): void {
    const clean = apiKey.trim();
    if (!clean) throw new Error('API Key 不能为空');
    const map = this.readAll();
    map[providerId || 'default'] = clean;
    this.writeAll(map);
  }
  remove(providerId: string): void {
    const map = this.readAll();
    delete map[providerId || 'default'];
    this.writeAll(map);
  }
}

const envCache = new Map<string, { val: string; at: number }>();
export function readSystemEnvVar(name: string): string {
  const k = (name || '').trim();
  if (!k) return '';
  if (process.env[k]?.trim()) return process.env[k]!.trim();
  const cached = envCache.get(k);
  if (cached && Date.now() - cached.at < 30_000) return cached.val;
  let val = '';
  if (process.platform === 'win32') {
    for (const hive of ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment']) {
      try {
        const out = execFileSync('reg', ['query', hive, '/v', k], { encoding: 'utf8', timeout: 1500, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        const m = out.match(/REG_(?:EXPAND_)?SZ\s+(.+)$/m);
        if (m?.[1]?.trim()) { val = m[1].trim(); break; }
      } catch { /* absent */ }
    }
  }
  envCache.set(k, { val, at: Date.now() });
  return val;
}

export function readCodexApiConfig(): ParsedCodexApiConfig {
  const codexDir = path.join(os.homedir(), '.codex');
  let providerId = '', activeModel = '';
  const providers: Record<string, Record<string, string>> = {};
  try {
    const txt = fs.readFileSync(path.join(codexDir, 'config.toml'), 'utf8');
    let sec = '';
    for (const raw of txt.split(/\r?\n/)) {
      const line = raw.replace(/#.*$/, '').trim();
      if (!line) continue;
      const sm = line.match(/^\[([^\]]+)\]$/);
      if (sm) { sec = sm[1].trim(); continue; }
      const kv = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
      if (!kv) continue;
      const val = kv[2].trim().replace(/^["']|["']$/g, '');
      if (!sec) {
        if (kv[1] === 'model_provider') providerId = val;
        else if (kv[1] === 'model') activeModel = val;
      } else if (sec.startsWith('model_providers.')) {
        const pid = sec.slice('model_providers.'.length).replace(/^["']|["']$/g, '');
        (providers[pid] ||= {})[kv[1]] = val;
      }
    }
  } catch { /* no config.toml */ }
  let authApiKey = '';
  try {
    const aj = JSON.parse(fs.readFileSync(path.join(codexDir, 'auth.json'), 'utf8'));
    if (typeof aj?.OPENAI_API_KEY === 'string') authApiKey = aj.OPENAI_API_KEY.trim();
  } catch { /* no auth.json */ }
  const p = (providerId && providers[providerId]) || {};
  const baseUrl = (p.base_url || '').trim().replace(/\/+$/, '');
  let origin = '';
  try { if (baseUrl) origin = new URL(baseUrl).origin; } catch { /* ignore */ }
  const envKeyName = (p.env_key || (authApiKey ? 'OPENAI_API_KEY' : '')).trim();
  const configured = Boolean(baseUrl || authApiKey);
  return {
    configured,
    providerId: providerId || (authApiKey ? 'openai' : ''),
    providerName: (p.name || providerId || 'OpenAI API').trim(),
    baseUrl: baseUrl || (authApiKey ? 'https://api.openai.com/v1' : ''),
    origin: origin || (authApiKey ? 'https://api.openai.com' : ''),
    activeModel,
    envKeyName,
    requiresOpenaiAuth: p.requires_openai_auth !== 'false',
    authApiKey
  };
}
