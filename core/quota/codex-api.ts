import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import type { CodexApiDailyStat, CodexApiModelStat, CodexApiSnapshot, MonitorConfig } from '../../shared/types';
import { todayKey } from '../store';
import { parseNewApiPricing, priceCodexTurn, type ProviderPricingData } from './codex-api-pricing';
import { CodexApiVault, readCodexApiConfig, readSystemEnvVar, type ParsedCodexApiConfig } from './codex-api-vault';

interface ParsedTurn {
  ts: number;
  date: string;
  provider: string;
  model: string;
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

async function fetchRemoteBalance(origin: string, apiKey: string, quotaPerUnit = 500_000, proxyPort?: number): Promise<RemoteBalanceRes> {
  const hdr = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' };
  const now = new Date();
  const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const end = todayKey(new Date(now.getTime() + 86_400_000));
  let lastErr = '';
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
          ts, date: todayKey(new Date(ts)),
          provider, model: String(p.model || curModel || 'unknown'),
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
          ts, date: todayKey(new Date(ts)),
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
  private fileCache = new Map<string, FileCacheEntry>();
  private parsedCfg: ParsedCodexApiConfig = readCodexApiConfig();
  private pricing: ProviderPricingData | null = null;
  private pricingAt = 0;
  private balance: RemoteBalanceRes = { balanceUsd: null, totalUsd: null, usedUsd: null, error: null };
  private balanceAt = 0;
  private lastError: string | null = null;

  constructor(dataDir: string) { this.vault = new CodexApiVault(dataDir); }

  private resolveKey(cfg: ParsedCodexApiConfig): { key: string; source: CodexApiSnapshot['keySource'] } {
    const v = this.vault.get(cfg.providerId || 'default');
    if (v) return { key: v, source: 'vault' };
    const envK = readSystemEnvVar(cfg.envKeyName);
    if (envK) return { key: envK, source: 'env' };
    if (cfg.authApiKey) return { key: cfg.authApiKey, source: 'auth' };
    return { key: '', source: 'none' };
  }

  bindApiKey(rawKey: string): void {
    this.parsedCfg = readCodexApiConfig();
    this.vault.set(this.parsedCfg.providerId || 'default', rawKey);
    this.balanceAt = 0;
  }

  unbindApiKey(): void {
    this.parsedCfg = readCodexApiConfig();
    this.vault.remove(this.parsedCfg.providerId || 'default');
    this.balance = { balanceUsd: null, totalUsd: null, usedUsd: null, error: null };
    this.balanceAt = 0;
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

  async refresh(monCfg: MonitorConfig, force = false, proxyPort?: number): Promise<CodexApiSnapshot> {
    this.parsedCfg = readCodexApiConfig();
    const c = this.parsedCfg;
    const remoteEnabled = Boolean(monCfg.codexApiRemoteBalanceEnabled);
    const now = Date.now();
    this.scanSessions();
    if (c.origin && (force || !this.pricing || now - this.pricingAt > 30 * 60_000)) {
      try {
        const [pJson, sJson] = await Promise.all([
          fetchJsonSmart(`${c.origin}/api/pricing`, { Accept: 'application/json' }, proxyPort).catch(() => null),
          fetchJsonSmart(`${c.origin}/api/status`, { Accept: 'application/json' }, proxyPort).catch(() => null)
        ]);
        if (pJson?.data || sJson?.data) {
          this.pricing = parseNewApiPricing(pJson, sJson, c.origin);
          this.pricingAt = now;
        }
      } catch { /* fallback pricing stays active */ }
    }
    if (!remoteEnabled) {
      this.balance = { balanceUsd: null, totalUsd: null, usedUsd: null, error: null };
      this.balanceAt = 0;
    } else if (c.origin) {
      const { key } = this.resolveKey(c);
      if (key && (force || !this.balanceAt || now - this.balanceAt > 120_000)) {
        this.balance = await fetchRemoteBalance(c.origin, key, this.pricing?.quotaPerUnit || 500_000, proxyPort);
        this.balanceAt = now;
      }
    }
    return this.getSnapshot(monCfg);
  }

  getSnapshot(monCfg: MonitorConfig): CodexApiSnapshot {
    const c = this.parsedCfg;
    const remoteEnabled = Boolean(monCfg.codexApiRemoteBalanceEnabled);
    const { key, source } = remoteEnabled ? this.resolveKey(c) : { key: '', source: 'none' as const };
    const groups = this.pricing?.groups || [];
    const selGrp = groups.find(g => g.name === monCfg.codexApiGroup) || groups.find(g => g.name === 'default') || groups[0];
    const effectiveGroupRatio = (typeof monCfg.codexApiGroupRatio === 'number' && monCfg.codexApiGroupRatio > 0)
      ? monCfg.codexApiGroupRatio
      : (selGrp?.ratio || 1);
    const effectiveGroup = (typeof monCfg.codexApiGroupRatio === 'number' && monCfg.codexApiGroupRatio > 0)
      ? '自定义'
      : (selGrp?.name || 'default');
    const table = this.pricing?.models || new Map();
    const scope = monCfg.codexApiScope === 'all_sessions' ? 'all_sessions' : 'provider_only';
    const allTurns = this.scanSessions();
    const turns = scope === 'all_sessions' || !c.providerId
      ? allTurns
      : allTurns.filter(t => t.provider === c.providerId);

    const today = todayKey();
    const monthPrefix = today.slice(0, 7);
    const dayMap = new Map<string, CodexApiDailyStat>();
    const modelMap = new Map<string, CodexApiModelStat>();
    let todayCostUsd = 0, todayTokens = 0, todayRequests = 0;
    let monthCostUsd = 0, monthTokens = 0, totalCostUsd = 0, totalTokens = 0;
    let sumIn = 0, sumCached = 0, sumOut = 0, sumReason = 0, sinceBalCost = 0;
    let lastTurnAt: number | null = null;

    for (const t of turns) {
      const cost = priceCodexTurn(t.model, t, table, effectiveGroupRatio);
      totalCostUsd += cost; totalTokens += t.totalTokens;
      sumIn += t.inputTokens; sumCached += t.cachedInputTokens;
      sumOut += t.outputTokens; sumReason += t.reasoningTokens;
      if (lastTurnAt === null || t.ts > lastTurnAt) lastTurnAt = t.ts;
      if (this.balanceAt > 0 && t.ts > this.balanceAt) sinceBalCost += cost;
      if (t.date === today) { todayCostUsd += cost; todayTokens += t.totalTokens; todayRequests += 1; }
      if (t.date.startsWith(monthPrefix)) { monthCostUsd += cost; monthTokens += t.totalTokens; }
      const d = dayMap.get(t.date) || { date: t.date, requests: 0, totalTokens: 0, costUsd: 0 };
      d.requests += 1; d.totalTokens += t.totalTokens; d.costUsd += cost;
      dayMap.set(t.date, d);
      const m = modelMap.get(t.model) || { model: t.model, requests: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 0, costUsd: 0 };
      m.requests += 1; m.inputTokens += t.inputTokens; m.cachedInputTokens += t.cachedInputTokens;
      m.cacheWriteTokens += t.cacheWriteTokens; m.outputTokens += t.outputTokens;
      m.reasoningTokens += t.reasoningTokens; m.totalTokens += t.totalTokens; m.costUsd += cost;
      modelMap.set(t.model, m);
    }

    const daily7d: CodexApiDailyStat[] = [];
    for (let i = 6; i >= 0; i--) {
      const dt = todayKey(new Date(Date.now() - i * 86_400_000));
      const row = dayMap.get(dt);
      daily7d.push(row ? { ...row, costUsd: Number(row.costUsd.toFixed(5)) } : { date: dt, requests: 0, totalTokens: 0, costUsd: 0 });
    }
    const modelBreakdown = [...modelMap.values()]
      .sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens)
      .slice(0, 8)
      .map(m => ({ ...m, costUsd: Number(m.costUsd.toFixed(5)) }));
    const offBal = remoteEnabled ? this.balance.balanceUsd : null;
    const estBal = offBal !== null ? Math.max(0, Number((offBal - sinceBalCost).toFixed(4))) : null;

    return {
      configured: c.configured || Boolean(key),
      providerId: c.providerId,
      providerName: c.providerName,
      baseUrl: c.baseUrl,
      siteUrl: this.pricing?.siteUrl || c.origin,
      activeModel: c.activeModel,
      envKeyName: c.envKeyName,
      keySource: source,
      hasApiKey: Boolean(key),
      remoteBalanceEnabled: remoteEnabled,
      siteCnyRate: this.pricing?.siteCnyRate || 0,
      officialBalanceUsd: offBal !== null ? Number(offBal.toFixed(4)) : null,
      officialTotalUsd: remoteEnabled && this.balance.totalUsd !== null ? Number(this.balance.totalUsd.toFixed(4)) : null,
      officialUsedUsd: remoteEnabled && this.balance.usedUsd !== null ? Number(this.balance.usedUsd.toFixed(4)) : null,
      estimatedBalanceUsd: estBal,
      balanceSyncedAt: remoteEnabled && this.balanceAt ? this.balanceAt : null,
      balanceError: remoteEnabled ? this.balance.error : null,
      pricingSyncedAt: this.pricingAt || null,
      pricingCount: table.size,
      availableGroups: groups,
      effectiveGroup,
      effectiveGroupRatio,
      scope,
      todayCostUsd: Number(todayCostUsd.toFixed(5)),
      todayTokens,
      todayRequests,
      monthCostUsd: Number(monthCostUsd.toFixed(5)),
      monthTokens,
      totalCostUsd: Number(totalCostUsd.toFixed(5)),
      totalTokens,
      totalRequests: turns.length,
      cacheHitRate: sumIn > 0 ? Math.min(1, sumCached / sumIn) : 0,
      reasoningShare: sumOut > 0 ? Math.min(1, sumReason / sumOut) : 0,
      daily7d,
      modelBreakdown,
      lastTurnAt,
      lastError: this.lastError
    };
  }
}
