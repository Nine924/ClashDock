import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { decompress as fzstdDecompress } from 'fzstd';
import yaml from 'js-yaml';
import { todayKey } from '../store';

export interface DshProviderInfo {
  id: string;
  displayName: string;
  baseUrl: string;
  origin: string;
  apiKeyEnv: string;
  models: string[];
}

export interface ParsedDshConfig {
  installed: boolean;
  homeDir: string;
  defaultProvider: string;
  defaultModel: string;
  providers: DshProviderInfo[];
}

export interface DshParsedTurn {
  ts: number;
  date: string;
  source: 'dsh';
  provider: string;
  model: string;
  requestedModel?: string;
  responseId?: string;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

export function resolveDshHome(): string {
  if (process.platform === 'win32' && process.env.APPDATA) {
    try {
      const p = path.join(process.env.APPDATA, 'DSH NEXT', 'home', 'desktop-next-last-home.json');
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (typeof j?.home === 'string' && j.home.trim() && fs.existsSync(j.home.trim())) return j.home.trim();
    } catch { /* fallback to ~/.dsh */ }
  }
  return path.join(os.homedir(), '.dsh');
}

function loadYamlSafe(txt: string): any {
  try { return yaml.load(txt); } catch {
    try { return yaml.load(txt.replace(/!!js\/[A-Za-z0-9_-]+/g, '')); } catch { return null; }
  }
}

export function readDshApiConfig(): ParsedDshConfig {
  const homeDir = resolveDshHome();
  const installed = fs.existsSync(homeDir);
  if (!installed) return { installed: false, homeDir, defaultProvider: '', defaultModel: '', providers: [] };
  let defaultProvider = '', defaultModel = '';
  const map = new Map<string, DshProviderInfo>();
  const patchFiles = [
    path.join(homeDir, 'profiles', 'desktop', 'cordis.patch.yml'),
    path.join(homeDir, 'profiles', 'web', 'cordis.patch.yml'),
    path.join(homeDir, 'cordis.patch.yml')
  ];
  for (const pf of patchFiles) {
    if (!fs.existsSync(pf)) continue;
    const doc = loadYamlSafe(fs.readFileSync(pf, 'utf8'));
    if (!Array.isArray(doc)) continue;
    for (const entry of doc) {
      if (!entry || typeof entry !== 'object') continue;
      if ((entry.id === 'agent-default-model' || String(entry.name || '').includes('default-model')) && entry.config) {
        if (!defaultProvider && entry.config.provider) defaultProvider = String(entry.config.provider).trim();
        if (!defaultModel && entry.config.model) defaultModel = String(entry.config.model).trim();
      }
      const provs = entry.config?.providers;
      if (!provs || typeof provs !== 'object') continue;
      for (const [id, raw] of Object.entries<any>(provs)) {
        if (!raw || typeof raw !== 'object' || map.has(id)) continue;
        const baseUrl = String(raw.baseURL || raw.baseUrl || raw.base_url || '').trim().replace(/\/+$/, '');
        if (!baseUrl) continue;
        let origin = '';
        try { origin = new URL(baseUrl).origin; } catch { continue; }
        const models = Array.isArray(raw.models) ? raw.models.map((m: any) => String(m?.id || m || '').trim()).filter(Boolean) : [];
        map.set(id, {
          id,
          displayName: String(raw.displayName || raw.name || id).trim(),
          baseUrl,
          origin,
          apiKeyEnv: String(raw.apiKeyEnv || raw.env_key || '').trim(),
          models
        });
      }
    }
  }
  return { installed, homeDir, defaultProvider, defaultModel, providers: [...map.values()] };
}

export function readDshCredentialRef(homeDir: string, refName: string): string {
  const k = (refName || '').trim();
  if (!k || !homeDir) return '';
  try {
    const doc = loadYamlSafe(fs.readFileSync(path.join(homeDir, '.credentials.yaml'), 'utf8'));
    const val = doc?.refs?.[k];
    return typeof val === 'string' ? val.trim() : '';
  } catch { return ''; }
}

function decompressSessionBuf(filePath: string, buf: Buffer): string {
  if (!filePath.endsWith('.zstd') && !filePath.endsWith('.zst')) return buf.toString('utf8');
  const nativeFn = (zlib as any).zstdDecompressSync;
  if (typeof nativeFn === 'function') return nativeFn(buf).toString('utf8');
  const u8 = fzstdDecompress(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
  return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('utf8');
}

export function parseDshSessionFile(filePath: string): DshParsedTurn[] {
  const turns: DshParsedTurn[] = [];
  const seen = new Set<string>();
  let curProv = '', curModel = '';
  try {
    const text = decompressSessionBuf(filePath, fs.readFileSync(filePath));
    for (const ln of text.split(/\r?\n/)) {
      if (!ln) continue;
      if (!ln.includes('"model/selection"') && !ln.includes('"request/header"') && !ln.includes('"usage"')) continue;
      let j: any;
      try { j = JSON.parse(ln); } catch { continue; }
      if (j.type === 'model/selection') {
        if (j.data?.provider) curProv = String(j.data.provider).trim();
        if (j.data?.model) curModel = String(j.data.model).trim();
        continue;
      }
      if (j.type === 'request/header') {
        const cfg = j.data?.header?.config;
        if (cfg?.provider) curProv = String(cfg.provider).trim();
        if (cfg?.model) curModel = String(cfg.model).trim();
        continue;
      }
      if ((j.type === 'assistant/message' || j.type === 'compaction/summary') && j.data?.usage) {
        const u = j.data.usage;
        let prov = String(j.data?.provider || curProv || '').trim();
        let mod = String(j.data?.model || curModel || '').trim();
        let respId = '';
        if (Array.isArray(j.data?.stream)) {
          for (let i = j.data.stream.length - 1; i >= 0; i--) {
            const r = j.data.stream[i]?.chunk?.replayState?.response;
            if (r && (r.provider || r.model || r.responseId)) {
              if (r.provider) prov = String(r.provider).trim();
              if (r.model) mod = String(r.model).trim();
              if (r.responseId) respId = String(r.responseId).trim();
              break;
            }
          }
        }
        const rawIn = Number(u.inputTokens) || 0;
        const cr = Number(u.cacheReadTokens) || 0;
        const cw = Number(u.cacheWriteTokens) || 0;
        const out = Number(u.outputTokens) || 0;
        const tot = Number(u.totalTokens) || (rawIn + cr + cw + out);
        if (tot <= 0) continue;
        const dedup = respId || `${filePath}:${j.seq ?? j.time}:${tot}`;
        if (seen.has(dedup)) continue;
        seen.add(dedup);
        const isExclusive = (cr + cw > 0) && Math.abs((rawIn + cr + cw + out) - tot) <= 4;
        const ts = Number(j.time) || Date.now();
        turns.push({
          ts, date: todayKey(new Date(ts)), source: 'dsh',
          provider: prov, model: mod || 'unknown',
          requestedModel: curModel || undefined,
          responseId: respId || undefined,
          inputTokens: isExclusive ? (rawIn + cr + cw) : rawIn,
          cachedInputTokens: cr, cacheWriteTokens: cw,
          outputTokens: out, reasoningTokens: Number(u.reasoningTokens) || 0, totalTokens: tot
        });
      }
    }
  } catch { /* ignore unreadable/corrupt session */ }
  return turns;
}

interface DshCacheEntry { mtimeMs: number; size: number; turns: DshParsedTurn[]; }

export class DshSessionScanner {
  private readonly cachePath: string;
  private cache = new Map<string, DshCacheEntry>();
  private scanning = false;
  private loaded = false;

  constructor(dataDir: string) {
    this.cachePath = path.join(dataDir, 'dsh_sessions_cache.json');
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(this.cachePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.cachePath, 'utf8'));
      if (raw?.v === 1 && raw.files && typeof raw.files === 'object') {
        for (const [k, v] of Object.entries<any>(raw.files)) {
          if (v && typeof v.mtimeMs === 'number' && typeof v.size === 'number' && Array.isArray(v.turns)) {
            this.cache.set(k, { mtimeMs: v.mtimeMs, size: v.size, turns: v.turns });
          }
        }
      }
    } catch { /* corrupt cache ignored */ }
  }

  private saveCache(): void {
    try {
      const files: Record<string, DshCacheEntry> = {};
      for (const [k, v] of this.cache) files[k] = v;
      const tmp = `${this.cachePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, files }));
      fs.renameSync(tmp, this.cachePath);
    } catch { /* ignore */ }
  }

  getCachedTurns(): DshParsedTurn[] {
    this.ensureLoaded();
    const out: DshParsedTurn[] = [];
    for (const e of this.cache.values()) out.push(...e.turns);
    return out;
  }

  async scanAsync(homeDir: string, onProgress?: () => void): Promise<DshParsedTurn[]> {
    this.ensureLoaded();
    if (this.scanning) return this.getCachedTurns();
    const root = path.join(homeDir, 'sessions');
    if (!fs.existsSync(root)) return this.getCachedTurns();
    this.scanning = true;
    try {
      const alive = new Set<string>();
      const dirty: Array<{ full: string; mtimeMs: number; size: number }> = [];
      const walk = (dir: string, depth: number) => {
        if (depth > 4) return;
        try {
          for (const f of fs.readdirSync(dir)) {
            const full = path.join(dir, f);
            const st = fs.statSync(full);
            if (st.isDirectory()) walk(full, depth + 1);
            else if (f.endsWith('.jsonl.zstd') || f.endsWith('.jsonl.zst') || f.endsWith('.jsonl')) {
              alive.add(full);
              const c = this.cache.get(full);
              if (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size) {
                dirty.push({ full, mtimeMs: st.mtimeMs, size: st.size });
              }
            }
          }
        } catch { /* ignore */ }
      };
      walk(root, 0);
      let pruned = false;
      for (const k of [...this.cache.keys()]) if (!alive.has(k)) { this.cache.delete(k); pruned = true; }
      dirty.sort((a, b) => b.mtimeMs - a.mtimeMs);
      let processed = 0;
      for (const item of dirty) {
        this.cache.set(item.full, { mtimeMs: item.mtimeMs, size: item.size, turns: parseDshSessionFile(item.full) });
        processed++;
        if (processed % 5 === 0) { this.saveCache(); onProgress?.(); }
        if (dirty.length > 1) await new Promise(r => setTimeout(r, 12));
      }
      if (processed > 0 || pruned) { this.saveCache(); onProgress?.(); }
    } finally {
      this.scanning = false;
    }
    return this.getCachedTurns();
  }
}
