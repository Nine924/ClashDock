import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import type { ApiClientSource, CodexApiSnapshot, FingerprintProbeRequest, FingerprintProbeResult, MonitorConfig } from '../../shared/types';
import { todayKey } from '../store';
import { buildMultiApiSnapshot, resolveProviderRuntime } from './codex-api-helpers';
import { parseNewApiPricing, parseSub2ApiPricing, type ProviderPricingData } from './codex-api-pricing';
import { CodexApiVault, readSystemEnvVar } from './codex-api-vault';
import { DshSessionScanner, readDshApiConfig, readDshCredentialRef, type ParsedDshConfig } from './dsh-api-reader';
import { runModelFingerprintProbe } from './model-fingerprint';
import { discoverAllApiProviders, type DiscoveredApiProvider, type MultiApiDiscoveryResult } from './multi-api-discovery';

interface ParsedTurn {
  ts: number;
  date: string;
  source: ApiClientSource;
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

interface RemoteBalanceRes {
  balanceUsd: number | null;
  totalUsd: number | null;
  usedUsd: number | null;
  inferredGroupRatio?: number | null;
  error: string | null;
}

async function fetchJsonSmart(urlStr: string, headers: Record<string, string>, proxyPort?: number): Promise<any> {
  const tryDirect = async () => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6500);
    try {
      const r = await fetch(urlStr, { headers, signal: ctrl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally { clearTimeout(t); }
  };
  try { return await tryDirect(); } catch (directErr) {
    if (!proxyPort) throw directErr;
    const u = new URL(urlStr);
    return new Promise((resolve, reject) => {
      const cReq = http.request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: `${u.hostname}:${u.port || 443}`, timeout: 4500 });
      cReq.on('connect', (res, sock) => {
        if (res.statusCode !== 200) { sock.destroy(); return reject(directErr); }
        const req = https.request({
          hostname: u.hostname, port: Number(u.port) || 443, path: u.pathname + u.search, method: 'GET', headers, timeout: 6500,
          createConnection: () => tls.connect({ socket: sock, servername: u.hostname })
        }, r => {
          let raw = ''; r.on('data', c => { raw += c; });
          r.on('end', () => {
            if (!r.statusCode || r.statusCode < 200 || r.statusCode >= 300) return reject(new Error(`HTTP ${r.statusCode || 0}`));
            try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
          });
        });
        req.on('timeout', () => req.destroy(new Error('请求超时')));
        req.on('error', reject);
        req.end();
      });
      cReq.on('timeout', () => { cReq.destroy(); reject(directErr); });
      cReq.on('error', () => reject(directErr));
      cReq.end();
    });
  }
}

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

async function trySub2ApiUsage(origin: string, hdr: Record<string, string>, proxyPort?: number): Promise<RemoteBalanceRes | null> {
  const u = await fetchJsonSmart(`${origin}/v1/usage`, hdr, proxyPort);
  if (!u || typeof u !== 'object') return null;
  const d = (u.data && typeof u.data === 'object' && !('remaining' in u) && !('balance' in u) && !('quota' in u)) ? u.data : u;
  const avail = numOrNull(d.remaining ?? d.quota?.remaining ?? d.balance);
  const tot = numOrNull(d.quota?.limit ?? d.quota?.total ?? d.subscription?.monthly_limit_usd ?? d.subscription?.daily_limit_usd);
  const used = numOrNull(d.quota?.used ?? d.usage?.total?.actual_cost ?? d.usage?.today?.actual_cost ?? d.subscription?.monthly_usage_usd ?? d.subscription?.daily_usage_usd);
  if (avail === null && used === null && tot === null) return null;
  const baseCost = numOrNull(d.usage?.total?.cost) ?? numOrNull(d.usage?.today?.cost);
  const actCost = numOrNull(d.usage?.total?.actual_cost) ?? numOrNull(d.usage?.today?.actual_cost);
  let inferredGroupRatio: number | null = null;
  if (baseCost !== null && baseCost > 0 && actCost !== null && actCost > 0) {
    const r = Number((actCost / baseCost).toFixed(4));
    if (r >= 0.01 && r <= 20) inferredGroupRatio = r;
  }
  return { balanceUsd: avail, totalUsd: tot, usedUsd: used, inferredGroupRatio, error: null };
}

async function fetchRemoteBalance(origin: string, apiKey: string, quotaPerUnit = 500_000, proxyPort?: number, siteType?: 'newapi' | 'sub2api' | 'unknown'): Promise<RemoteBalanceRes> {
  const hdr = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' };
  const now = new Date();
  const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const end = todayKey(new Date(now.getTime() + 86_400_000));
  let lastErr = '';
  if (siteType === 'sub2api') {
    try {
      const subRes = await trySub2ApiUsage(origin, hdr, proxyPort);
      if (subRes) return subRes;
    } catch (e: any) { lastErr = e?.message || ''; }
  }
  try {
    const tu = await fetchJsonSmart(`${origin}/api/usage/token/`, hdr, proxyPort);
    const d = tu?.data;
    if (d && (d.user_quota || Number.isFinite(Number(d.total_used)))) {
      const unit = quotaPerUnit > 0 ? quotaPerUnit : 500_000;
      const unlimited = Boolean(d.unlimited_quota);
      const uAvail = Number(d.user_quota?.total_available);
      const avail = unlimited ? (Number.isFinite(uAvail) ? uAvail / unit : null) : (Number.isFinite(Number(d.total_available)) ? Number(d.total_available) / unit : null);
      const used = Number.isFinite(Number(d.total_used)) ? Number(d.total_used) / unit : null;
      const granted = !unlimited && Number.isFinite(Number(d.total_granted)) && Number(d.total_granted) > 0 ? Number(d.total_granted) / unit : null;
      if (avail !== null || used !== null) return { balanceUsd: avail, totalUsd: granted, usedUsd: used, error: null };
    }
  } catch (e: any) { lastErr = e?.message || ''; }
  try {
    const sub = await fetchJsonSmart(`${origin}/v1/dashboard/billing/subscription`, hdr, proxyPort);
    const hard = Number(sub?.hard_limit_usd ?? sub?.system_hard_limit_usd);
    if (Number.isFinite(hard)) {
      const use = await fetchJsonSmart(`${origin}/v1/dashboard/billing/usage?start_date=${start}&end_date=${end}`, hdr, proxyPort).catch(() => null);
      const usedUsd = Number.isFinite(Number(use?.total_usage)) ? Number(use.total_usage) / 100 : null;
      const unlimited = hard >= 99_999_999;
      return {
        totalUsd: unlimited ? null : hard,
        usedUsd,
        balanceUsd: !unlimited && usedUsd !== null ? Math.max(0, hard - usedUsd) : (!unlimited ? hard : null),
        error: null
      };
    }
  } catch (e: any) { lastErr = e?.message || ''; }
  for (const ep of ['/api/v1/credits', '/v1/dashboard/billing/credit_grants']) {
    try {
      const j = await fetchJsonSmart(`${origin}${ep}`, hdr, proxyPort);
      const tot = Number(j?.data?.total_credits ?? j?.total_granted);
      const used = Number(j?.data?.total_usage ?? j?.total_used);
      const avail = Number(j?.total_available);
      if (Number.isFinite(avail) || Number.isFinite(tot)) {
        return { totalUsd: Number.isFinite(tot) ? tot : null, usedUsd: Number.isFinite(used) ? used : null, balanceUsd: Number.isFinite(avail) ? avail : (Number.isFinite(tot) && Number.isFinite(used) ? Math.max(0, tot - used) : null), error: null };
      }
    } catch (e: any) { if (!lastErr) lastErr = e?.message || ''; }
  }
  if (siteType !== 'sub2api') {
    try {
      const subRes = await trySub2ApiUsage(origin, hdr, proxyPort);
      if (subRes) return subRes;
    } catch (e: any) { if (!lastErr) lastErr = e?.message || ''; }
  }
  return { balanceUsd: null, totalUsd: null, usedUsd: null, error: lastErr || '该 API 站点不支持余额查询接口' };
}

interface FileCacheEntry { mtimeMs: number; size: number; turns: ParsedTurn[]; }

function parseSessionFile(filePath: string): ParsedTurn[] {
  const turns: ParsedTurn[] = [];
  const seen = new Set<string>();
  let provider = '', curModel = '';
  try {
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    let hasRecordEvents = false;
    for (const ln of lines) {
      if (!ln) continue;
      if (ln.includes('"token_usage_record"')) hasRecordEvents = true;
    }
    for (const ln of lines) {
      if (!ln || (!ln.includes('"session_meta"') && !ln.includes('"turn_context"') && !ln.includes('"token_usage_record"') && (!(!hasRecordEvents && ln.includes('"token_count"'))))) continue;
      let j: any;
      try { j = JSON.parse(ln); } catch { continue; }
      if (j.type === 'session_meta') {
        provider = String(j.payload?.model_provider || '').trim();
        continue;
      }
      if (j.type === 'turn_context') {
        if (j.payload?.model) curModel = String(j.payload.model).trim();
        continue;
      }
      if (j.type === 'token_usage_record' && j.payload?.usage) {
        const p = j.payload;
        const u = p.usage;
        const dedup = String(p.response_id || `${j.timestamp}:${u.total_tokens}`);
        if (seen.has(dedup)) continue;
        seen.add(dedup);
        const ts = Date.parse(String(j.timestamp || '')) || Date.now();
        turns.push({
          ts, date: todayKey(new Date(ts)), source: 'codex',
          provider, model: String(p.model || curModel || 'unknown'),
          requestedModel: curModel || undefined,
          responseId: p.response_id ? String(p.response_id) : undefined,
          inputTokens: Number(u.input_tokens) || 0,
          cachedInputTokens: Number(u.cached_input_tokens) || 0,
          cacheWriteTokens: Number(u.cache_write_input_tokens) || 0,
          outputTokens: Number(u.output_tokens) || 0,
          reasoningTokens: Number(u.reasoning_output_tokens) || 0,
          totalTokens: Number(u.total_tokens) || ((Number(u.input_tokens) || 0) + (Number(u.output_tokens) || 0))
        });
      } else if (!hasRecordEvents && j.type === 'event_msg' && j.payload?.type === 'token_count' && j.payload?.info?.last_token_usage) {
        const u = j.payload.info.last_token_usage;
        const tot = Number(j.payload.info.total_token_usage?.total_tokens) || 0;
        const dedup = `${tot}:${u.total_tokens}`;
        if (!u.total_tokens || seen.has(dedup)) continue;
        seen.add(dedup);
        const ts = Date.parse(String(j.timestamp || '')) || Date.now();
        turns.push({
          ts, date: todayKey(new Date(ts)), source: 'codex',
          provider, model: curModel || 'unknown',
          inputTokens: Number(u.input_tokens) || 0,
          cachedInputTokens: Number(u.cached_input_tokens) || 0,
          cacheWriteTokens: Number(u.cache_write_input_tokens) || 0,
          outputTokens: Number(u.output_tokens) || 0,
          reasoningTokens: Number(u.reasoning_output_tokens) || 0,
          totalTokens: Number(u.total_tokens) || 0
        });
      }
    }
  } catch { /* ignore unreadable file */ }
  return turns;
}

export class CodexApiMonitor {
  private readonly vault: CodexApiVault;
  private readonly dshScanner: DshSessionScanner;
  private fileCache = new Map<string, FileCacheEntry>();
  private parsedDsh: ParsedDshConfig = readDshApiConfig();
  private discovery: MultiApiDiscoveryResult = discoverAllApiProviders(this.parsedDsh);
  private pricingMap = new Map<string, { data: ProviderPricingData | null; at: number }>();
  private balanceMap = new Map<string, { res: RemoteBalanceRes; at: number }>();
  private lastError: string | null = null;

  constructor(dataDir: string) {
    this.vault = new CodexApiVault(dataDir);
    this.dshScanner = new DshSessionScanner(dataDir);
  }

  private resolveKeyForProvider(p: DiscoveredApiProvider): { key: string; source: CodexApiSnapshot['keySource'] } {
    const v = this.vault.get(p.key) || (p.codexProviderIds[0] ? this.vault.get(p.codexProviderIds[0]) : '') || (p.isPrimary ? this.vault.get('default') : '');
    if (v) return { key: v, source: 'vault' };
    for (const ek of p.envKeyNames) {
      const envK = readSystemEnvVar(ek);
      if (envK) return { key: envK, source: 'env' };
    }
    if (p.authApiKey) return { key: p.authApiKey, source: 'auth' };
    for (const ek of p.envKeyNames) {
      const dk = readDshCredentialRef(this.parsedDsh.homeDir, ek);
      if (dk) return { key: dk, source: 'auth' };
    }
    return { key: '', source: 'none' };
  }

  bindApiKey(rawKey: string, providerKey?: string): void {
    this.parsedDsh = readDshApiConfig();
    this.discovery = discoverAllApiProviders(this.parsedDsh);
    const key = (providerKey && providerKey !== '__all__') ? providerKey : (this.discovery.primaryKey || 'default');
    this.vault.set(key, rawKey);
    this.balanceMap.delete(key);
  }

  unbindApiKey(providerKey?: string): void {
    this.parsedDsh = readDshApiConfig();
    this.discovery = discoverAllApiProviders(this.parsedDsh);
    const key = (providerKey && providerKey !== '__all__') ? providerKey : (this.discovery.primaryKey || 'default');
    this.vault.remove(key);
    const prov = this.discovery.providers.find(x => x.key === key);
    if (prov?.codexProviderIds[0]) this.vault.remove(prov.codexProviderIds[0]);
    this.balanceMap.delete(key);
  }

  async probeFingerprint(monCfg: MonitorConfig, req: FingerprintProbeRequest, proxyPort?: number): Promise<FingerprintProbeResult> {
    this.parsedDsh = readDshApiConfig();
    this.discovery = discoverAllApiProviders(this.parsedDsh, {
      customProviders: monCfg.codexApiCustomProviders,
      hiddenProviders: monCfg.codexApiHiddenProviders
    });
    const list = this.discovery.providers;
    const p = (req.providerKey && req.providerKey !== '__all__' ? list.find(x => x.key === req.providerKey) : null)
      || list.find(x => x.key === this.discovery.primaryKey) || list[0];
    if (!p || !p.baseUrl) throw new Error('未找到可用的 API 渠道地址');
    const model = (req.model || p.activeModel || '').trim();
    if (!model) throw new Error('请输入或选择要检测的模型 ID');
    const apiKey = (req.tempApiKey || '').trim() || this.resolveKeyForProvider(p).key;
    if (!apiKey) throw new Error('未检测到可用 API Key，请在下方粘贴临时测试 Key 或先配置渠道 Key');
    return runModelFingerprintProbe({
      providerKey: p.key, providerName: p.name, baseUrl: p.baseUrl, apiKey,
      model, mode: req.mode === 'deep' ? 'deep' : 'quick', proxyPort
    });
  }

  private scanSessions(): ParsedTurn[] {
    const root = path.join(os.homedir(), '.codex', 'sessions');
    if (!fs.existsSync(root)) return [];
    const alive = new Set<string>();
    const walk = (dir: string, depth: number) => {
      if (depth > 4) return;
      try {
        for (const f of fs.readdirSync(dir)) {
          const full = path.join(dir, f);
          const st = fs.statSync(full);
          if (st.isDirectory()) walk(full, depth + 1);
          else if (f.endsWith('.jsonl')) {
            alive.add(full);
            const c = this.fileCache.get(full);
            if (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size) {
              this.fileCache.set(full, { mtimeMs: st.mtimeMs, size: st.size, turns: parseSessionFile(full) });
            }
          }
        }
      } catch { /* ignore */ }
    };
    walk(root, 0);
    for (const k of this.fileCache.keys()) if (!alive.has(k)) this.fileCache.delete(k);
    const all: ParsedTurn[] = [];
    for (const e of this.fileCache.values()) all.push(...e.turns);
    return all;
  }

  async refresh(monCfg: MonitorConfig, force = false, proxyPort?: number, onProgress?: () => void): Promise<CodexApiSnapshot> {
    this.parsedDsh = readDshApiConfig();
    this.discovery = discoverAllApiProviders(this.parsedDsh, {
      customProviders: monCfg.codexApiCustomProviders,
      hiddenProviders: monCfg.codexApiHiddenProviders
    });
    const now = Date.now();
    this.scanSessions();
    if (this.parsedDsh.installed) {
      const scanP = this.dshScanner.scanAsync(this.parsedDsh.homeDir, onProgress).catch(() => []);
      await Promise.race([scanP, new Promise(r => setTimeout(r, 450))]);
    }
    await Promise.all(this.discovery.providers.map(async p => {
      const curPricing = this.pricingMap.get(p.origin);
      const rt = resolveProviderRuntime(monCfg, p, curPricing?.data || null);
      if (!rt.enabled) return;
      if (p.origin && (force || !curPricing || now - curPricing.at > 30 * 60_000)) {
        try {
          const [pJson, sJson] = await Promise.all([
            fetchJsonSmart(`${p.origin}/api/pricing`, { Accept: 'application/json' }, proxyPort).catch(() => null),
            fetchJsonSmart(`${p.origin}/api/status`, { Accept: 'application/json' }, proxyPort).catch(() => null)
          ]);
          let parsed = (pJson?.data || sJson?.data) ? parseNewApiPricing(pJson, sJson, p.origin) : null;
          if (!parsed) {
            const subPub = await fetchJsonSmart(`${p.origin}/api/v1/settings/public`, { Accept: 'application/json' }, proxyPort).catch(() => null);
            const sd = subPub?.data;
            if (sd && typeof sd === 'object' && ('model_plaza_enabled' in sd || 'site_name' in sd || 'registration_enabled' in sd)) {
              const plazaJson = (sd.model_plaza_enabled && !sd.model_plaza_require_auth)
                ? await fetchJsonSmart(`${p.origin}/api/v1/model-plaza`, { Accept: 'application/json' }, proxyPort).catch(() => null)
                : null;
              parsed = parseSub2ApiPricing(subPub, plazaJson, p.origin);
            }
          }
          this.pricingMap.set(p.origin, { data: parsed, at: now });
        } catch {
          if (!curPricing) this.pricingMap.set(p.origin, { data: null, at: now });
        }
      }
      if (!rt.remoteBalanceEnabled) {
        this.balanceMap.delete(p.key);
      } else if (p.origin) {
        const { key } = this.resolveKeyForProvider(p);
        const curBal = this.balanceMap.get(p.key);
        if (key && (force || !curBal || now - curBal.at > 120_000)) {
          const pd = this.pricingMap.get(p.origin)?.data;
          const res = await fetchRemoteBalance(p.origin, key, pd?.quotaPerUnit || 500_000, proxyPort, pd?.siteType);
          this.balanceMap.set(p.key, { res, at: now });
        }
      }
    }));
    return this.getSnapshot(monCfg);
  }

  getSnapshot(monCfg: MonitorConfig): CodexApiSnapshot {
    this.discovery = discoverAllApiProviders(this.parsedDsh, {
      customProviders: monCfg.codexApiCustomProviders,
      hiddenProviders: monCfg.codexApiHiddenProviders
    });
    const codexTurns = this.scanSessions();
    const dshTurns = this.parsedDsh.installed ? this.dshScanner.getCachedTurns() : [];
    return buildMultiApiSnapshot({
      monCfg,
      discovery: this.discovery,
      codexTurns,
      dshTurns,
      dshProvidersRaw: this.parsedDsh.providers,
      pricingMap: this.pricingMap,
      balanceMap: this.balanceMap,
      resolveKey: (p) => this.resolveKeyForProvider(p),
      lastError: this.lastError
    });
  }
}
