import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AiAccountQuota, AiQuotaBucket, AiQuotaPool } from '../../shared/types';
import { locateCodexBinary } from './app-detect';
import { parseIsoMs } from './parser';

export interface CodexReadResult {
  connected: boolean;
  email: string | null;
  tier: AiAccountQuota['tier'];
  tierLabel: string;
  workspaceName: string | null;
  credits: { hasCredits: boolean; unlimited: boolean; balance: string | null } | null;
  pools: AiQuotaPool[];
  error: string | null;
}

export function parseCodexTier(planType?: string | null): { tier: AiAccountQuota['tier']; tierLabel: string } {
  const p = String(planType || '').trim().toLowerCase();
  if (p === 'pro') return { tier: 'PRO', tierLabel: 'ChatGPT Pro' };
  if (p === 'plus') return { tier: 'PLUS', tierLabel: 'ChatGPT Plus' };
  if (p === 'team') return { tier: 'TEAM', tierLabel: 'ChatGPT Team' };
  if (p === 'enterprise') return { tier: 'ENTERPRISE', tierLabel: 'ChatGPT Enterprise' };
  if (p === 'go') return { tier: 'GO', tierLabel: 'ChatGPT Go' };
  if (p === 'edu') return { tier: 'EDU', tierLabel: 'ChatGPT Edu' };
  if (p === 'free') return { tier: 'FREE', tierLabel: 'ChatGPT Free' };
  return { tier: 'UNKNOWN', tierLabel: p ? `ChatGPT ${p}` : 'Codex' };
}

export function codexWindowShortLabel(mins?: number | null, win: '5h' | 'weekly' = '5h'): string {
  if (typeof mins === 'number' && mins > 0) {
    if (mins <= 360) return '5h';
    if (mins <= 1440) return '日';
    if (mins <= 12000) return '周';
    return '月';
  }
  return win === 'weekly' ? '周' : '5h';
}

function normalizeCodexBucket(raw: any, fallbackWin: '5h' | 'weekly'): AiQuotaBucket | null {
  if (!raw || typeof raw !== 'object') return null;
  const usedRaw = raw.usedPercent ?? raw.used_percent;
  if (usedRaw === undefined || usedRaw === null || !Number.isFinite(Number(usedRaw))) return null;
  const usedPct = Math.max(0, Math.min(100, Number(Number(usedRaw).toFixed(1))));
  const remainingPct = Number(Math.max(0, 100 - usedPct).toFixed(1));
  const mins = Number(raw.windowDurationMins ?? raw.window_minutes) || (raw.limit_window_seconds ? Math.round(Number(raw.limit_window_seconds) / 60) : null);
  const resetAt = parseIsoMs(raw.resetsAt ?? raw.resets_at ?? raw.reset_at);
  const win: '5h' | 'weekly' = mins ? (mins <= 1440 ? '5h' : 'weekly') : fallbackWin;
  const short = codexWindowShortLabel(mins, win);
  return {
    window: win,
    windowMinutes: mins,
    remainingPct,
    usedPct,
    resetAt,
    resetTimeIso: resetAt ? new Date(resetAt).toISOString() : null,
    estimatedReset: false,
    label: `${short}额度`
  };
}

export function parseCodexPools(payload: any): { pools: AiQuotaPool[]; planType: string | null; credits: CodexReadResult['credits'] } {
  const byId = payload?.rateLimitsByLimitId && typeof payload.rateLimitsByLimitId === 'object'
    ? Object.values(payload.rateLimitsByLimitId)
    : [];
  const list: any[] = byId.length ? byId : (payload?.rateLimits ? [payload.rateLimits] : payload?.primary || payload?.secondary ? [payload] : []);
  const pools: AiQuotaPool[] = [];
  let planType: string | null = payload?.rateLimits?.planType || payload?.planType || payload?.plan_type || null;
  let credits: CodexReadResult['credits'] = null;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    if (!planType && (item.planType || item.plan_type)) planType = String(item.planType || item.plan_type);
    if (!credits && item.credits && typeof item.credits === 'object') {
      credits = {
        hasCredits: Boolean(item.credits.hasCredits ?? item.credits.has_credits),
        unlimited: Boolean(item.credits.unlimited),
        balance: item.credits.balance != null ? String(item.credits.balance) : null
      };
    }
    const id = String(item.limitId || item.limit_id || 'codex');
    const isMain = id === 'codex' || !item.limitName;
    const b1 = normalizeCodexBucket(item.primary, '5h');
    const b2 = normalizeCodexBucket(item.secondary, 'weekly');
    if (!b1 && !b2) continue;
    const pool: AiQuotaPool = {
      poolKey: isMain ? 'Codex' : id,
      poolLabel: isMain ? 'Codex (GPT)' : String(item.limitName || id),
      fiveHour: null,
      weekly: null
    };
    for (const b of [b1, b2]) {
      if (!b) continue;
      if (b.window === '5h' && !pool.fiveHour) pool.fiveHour = b;
      else if (b.window === 'weekly' && !pool.weekly) pool.weekly = b;
      else if (!pool.fiveHour) pool.fiveHour = b;
      else if (!pool.weekly) pool.weekly = b;
    }
    pools.push(pool);
  }
  pools.sort((a, b) => (a.poolKey === 'Codex' ? -1 : b.poolKey === 'Codex' ? 1 : a.poolLabel.localeCompare(b.poolLabel)));
  return { pools, planType, credits };
}

function readCodexAuthMeta(): { email: string | null; planType: string | null; mtimeMs: number } {
  const p = path.join(os.homedir(), '.codex', 'auth.json');
  try {
    if (!fs.existsSync(p)) return { email: null, planType: null, mtimeMs: 0 };
    const st = fs.statSync(p);
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    const idTok = j?.tokens?.id_token;
    if (typeof idTok === 'string' && idTok.split('.').length === 3) {
      const payload = JSON.parse(Buffer.from(idTok.split('.')[1], 'base64url').toString('utf8'));
      const claim = payload?.['https://api.openai.com/auth'] || {};
      return {
        email: payload?.email ? String(payload.email).trim().toLowerCase() : null,
        planType: claim?.chatgpt_plan_type ? String(claim.chatgpt_plan_type) : null,
        mtimeMs: st.mtimeMs
      };
    }
    return { email: null, planType: null, mtimeMs: st.mtimeMs };
  } catch { return { email: null, planType: null, mtimeMs: 0 }; }
}

function readLatestSessionRateLimits(): any | null {
  const root = path.join(os.homedir(), '.codex', 'sessions');
  if (!fs.existsSync(root)) return null;
  const files: { p: string; m: number }[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 4) return;
    try {
      for (const f of fs.readdirSync(dir)) {
        const full = path.join(dir, f);
        const st = fs.statSync(full);
        if (st.isDirectory()) walk(full, depth + 1);
        else if (f.endsWith('.jsonl')) files.push({ p: full, m: st.mtimeMs });
      }
    } catch { /* ignore */ }
  };
  walk(root, 0);
  files.sort((a, b) => b.m - a.m);
  for (const f of files.slice(0, 5)) {
    try {
      const lines = fs.readFileSync(f.p, 'utf8').split(/\r?\n/).reverse();
      for (const l of lines) {
        if (!l.includes('rate_limits')) continue;
        const j = JSON.parse(l);
        const rl = j?.payload?.rate_limits || j?.rate_limits;
        if (rl && (rl.primary || rl.secondary)) return rl;
      }
    } catch { /* ignore */ }
  }
  return null;
}

function queryCodexAppServer(binPath: string, proxyPort?: number, timeoutMs = 9000): Promise<{ account: any; limits: any }> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (proxyPort && proxyPort > 0) {
      env.HTTP_PROXY = `http://127.0.0.1:${proxyPort}`;
      env.HTTPS_PROXY = `http://127.0.0.1:${proxyPort}`;
    }
    const isCmd = /\.cmd$/i.test(binPath);
    const child = spawn(binPath, ['app-server'], { env, shell: isCmd, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    let done = false, buf = '', account: any = null, limits: any = null, got2 = false, got3 = false;
    const finish = (err: Error | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { child.kill(); } catch { /* ignore */ }
      if (err) reject(err); else resolve({ account, limits });
    };
    const timer = setTimeout(() => finish(new Error('Codex 服务读取超时')), timeoutMs);
    const send = (obj: unknown) => { try { child.stdin.write(JSON.stringify(obj) + '\n'); } catch { /* ignore */ } };
    child.on('error', e => finish(e));
    child.on('exit', () => { if (!done && (!got2 || !got3)) finish(new Error('Codex 本地服务意外退出')); });
    child.stdout.on('data', chunk => {
      buf += chunk.toString('utf8');
      let nl: number;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 1) {
            send({ jsonrpc: '2.0', method: 'initialized', params: {} });
            send({ jsonrpc: '2.0', id: 2, method: 'account/read', params: { refreshToken: false } });
            send({ jsonrpc: '2.0', id: 3, method: 'account/rateLimits/read', params: {} });
          } else if (msg.id === 2) { got2 = true; account = msg.result?.account || null; }
          else if (msg.id === 3) { got3 = true; limits = msg.result || null; }
          if (got2 && got3) finish(null);
        } catch { /* ignore non-json */ }
      }
    });
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'clash-personal', version: '2.2.0' } } });
  });
}

export class CodexQuotaReader {
  private lastRes: CodexReadResult | null = null;
  private lastFetchAt = 0;
  private lastAuthMtime = 0;

  async readActiveQuota(forceRefresh = false, proxyPort?: number): Promise<CodexReadResult> {
    const authMeta = readCodexAuthMeta();
    const now = Date.now();
    const authChanged = authMeta.mtimeMs > 0 && authMeta.mtimeMs !== this.lastAuthMtime;
    if (!forceRefresh && !authChanged && this.lastRes && now - this.lastFetchAt < 120_000) {
      return this.lastRes;
    }
    const bin = locateCodexBinary();
    let appErr: string | null = null;
    if (bin) {
      try {
        const { account, limits } = await queryCodexAppServer(bin, proxyPort);
        const parsed = parseCodexPools(limits);
        const email = String(account?.email || authMeta.email || '').trim().toLowerCase() || null;
        const { tier, tierLabel } = parseCodexTier(parsed.planType || account?.planType || authMeta.planType);
        const res: CodexReadResult = {
          connected: Boolean(email || parsed.pools.length),
          email,
          tier,
          tierLabel,
          workspaceName: account?.workspaceName || null,
          credits: parsed.credits,
          pools: parsed.pools,
          error: email || parsed.pools.length ? null : 'Codex 尚未登录账号'
        };
        this.lastRes = res;
        this.lastFetchAt = now;
        this.lastAuthMtime = readCodexAuthMeta().mtimeMs;
        return res;
      } catch (e: any) { appErr = e?.message || 'Codex 额度读取失败'; }
    }
    const localRl = readLatestSessionRateLimits();
    if (localRl || authMeta.email) {
      const parsed = localRl ? parseCodexPools(localRl) : { pools: [], planType: null, credits: null };
      const { tier, tierLabel } = parseCodexTier(parsed.planType || authMeta.planType);
      const res: CodexReadResult = {
        connected: Boolean(parsed.pools.length),
        email: authMeta.email,
        tier,
        tierLabel,
        workspaceName: null,
        credits: parsed.credits,
        pools: parsed.pools,
        error: parsed.pools.length ? null : (appErr || '请登录 Codex 后再刷新额度')
      };
      this.lastRes = res;
      this.lastFetchAt = now;
      this.lastAuthMtime = authMeta.mtimeMs;
      return res;
    }
    return { connected: false, email: null, tier: 'UNKNOWN', tierLabel: 'Codex', workspaceName: null, credits: null, pools: [], error: appErr || '未检测到已登录的 Codex 账号' };
  }
}
