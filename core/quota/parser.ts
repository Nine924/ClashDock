import type { AiQuotaBucket, AiQuotaPool } from '../../shared/types';

export interface ParsedUserIdentity {
  email: string;
  tier: 'ULTRA' | 'PRO' | 'FREE' | 'UNKNOWN';
  tierLabel: string;
}

export function parseIsoMs(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? v : v * 1000;
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}

export function maskEmail(email: string): string {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 0) return s;
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  const keep = local.length <= 2 ? local[0] : `${local.slice(0, 2)}***${local.length > 4 ? local.slice(-1) : ''}`;
  return `${keep}@${domain}`;
}

export function extractUserIdentity(statusPayload: any): ParsedUserIdentity {
  const us = statusPayload?.userStatus || statusPayload || {};
  const email = String(us.email || us.userEmail || us.name || '').trim().toLowerCase();
  const planBlob = [
    us.planStatus?.planInfo?.planName,
    us.planStatus?.planInfo?.teamsTier,
    us.userTier?.name,
    us.userTier?.id,
    us.currentTier?.name,
    us.paidTier?.name,
    us.tier,
    statusPayload?.currentTier?.name,
    statusPayload?.paidTier?.name
  ].filter(Boolean).join(' ');
  let tier: ParsedUserIdentity['tier'] = 'UNKNOWN';
  let tierLabel = 'Standard';
  if (/ultra/i.test(planBlob)) { tier = 'ULTRA'; tierLabel = 'Google AI Ultra'; }
  else if (/\bpro\b|g1-pro|standard-tier|individual-pro/i.test(planBlob)) { tier = 'PRO'; tierLabel = 'Google AI Pro'; }
  else if (/free|legacy|basic/i.test(planBlob)) { tier = 'FREE'; tierLabel = 'Free'; }
  return { email, tier, tierLabel };
}

export function normalizeBucket(raw: any, window: '5h' | 'weekly', nowMs = Date.now()): AiQuotaBucket | null {
  if (!raw || typeof raw !== 'object') return null;
  const resetAt = parseIsoMs(raw.resetTime || raw.resetAt);
  let frac: number | null = null;
  if (raw.disabled === true) {
    frac = 0;
  } else if (raw.remainingFraction !== undefined && raw.remainingFraction !== null && Number.isFinite(Number(raw.remainingFraction))) {
    frac = Math.max(0, Math.min(1, Number(raw.remainingFraction)));
  } else if (resetAt !== null && resetAt > nowMs) {
    frac = 0;
  }
  if (frac === null) return null;
  const remainingPct = Number((frac * 100).toFixed(1));
  return {
    window,
    remainingPct,
    usedPct: Number(((1 - frac) * 100).toFixed(1)),
    resetAt,
    resetTimeIso: resetAt ? new Date(resetAt).toISOString() : null,
    estimatedReset: false,
    label: typeof raw.displayName === 'string' ? raw.displayName : undefined
  };
}

export function classifyWindow(bucket: any, nowMs = Date.now()): '5h' | 'weekly' {
  const text = `${bucket?.window || ''} ${bucket?.bucketId || ''} ${bucket?.displayName || ''}`.toLowerCase();
  if (/(?:^|[-_\s])5h(?:$|[-_\s])|five[-_\s]?hour/.test(text)) return '5h';
  if (/week|7d|7[-_\s]?day/.test(text)) return 'weekly';
  const resetAt = parseIsoMs(bucket?.resetTime || bucket?.resetAt);
  if (resetAt && resetAt - nowMs > 6.5 * 3600_000) return 'weekly';
  return '5h';
}

export function classifyPool(groupName = '', groupDesc = '', bucketId = '', bucketName = ''): { poolKey: string; poolLabel: string } {
  const primary = `${bucketId} ${bucketName} ${groupName}`;
  if (/carbon/i.test(primary) || (/\bcarbon\b/i.test(groupDesc) && !/^gemini models$/i.test(groupName.trim()))) {
    return { poolKey: 'Carbon', poolLabel: 'Gemini 4 Carbon' };
  }
  if (/argon/i.test(primary) || (/\bargon\b/i.test(groupDesc) && !/^gemini models$/i.test(groupName.trim()))) {
    return { poolKey: 'Argon', poolLabel: 'Gemini 4 Argon' };
  }
  if (/claude|anthropic|gpt|openai|third[-_\s]?party/i.test(primary) || (!/gemini/i.test(primary) && /claude|gpt|third[-_\s]?party/i.test(groupDesc))) {
    return { poolKey: 'Claude & GPT', poolLabel: 'Claude & GPT' };
  }
  if (/gemini/i.test(`${primary} ${groupDesc}`)) {
    return { poolKey: 'Gemini', poolLabel: 'Gemini' };
  }
  const clean = (groupName || bucketName || bucketId || 'Other').trim();
  return { poolKey: clean, poolLabel: clean };
}

export function parseQuotaPools(summaryPayload: any, statusPayload?: any, nowMs = Date.now()): AiQuotaPool[] {
  const root = summaryPayload?.response || summaryPayload || {};
  const map = new Map<string, AiQuotaPool>();
  const ensure = (poolKey: string, poolLabel: string) => {
    let p = map.get(poolKey);
    if (!p) { p = { poolKey, poolLabel, fiveHour: null, weekly: null }; map.set(poolKey, p); }
    return p;
  };
  const putBucket = (p: AiQuotaPool, b: AiQuotaBucket) => {
    if (b.window === '5h') {
      if (!p.fiveHour || b.remainingPct < p.fiveHour.remainingPct) p.fiveHour = b;
    } else if (!p.weekly || b.remainingPct < p.weekly.remainingPct) {
      p.weekly = b;
    }
  };
  const groups = Array.isArray(root.groups) ? root.groups : [];
  for (const g of groups) {
    const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
    for (const raw of buckets) {
      const win = classifyWindow(raw, nowMs);
      const b = normalizeBucket(raw, win, nowMs);
      if (!b) continue;
      const { poolKey, poolLabel } = classifyPool(g.displayName || g.name, g.description, raw.bucketId || raw.id, raw.displayName);
      putBucket(ensure(poolKey, poolLabel), b);
    }
  }
  if (map.size === 0 && Array.isArray(root.buckets)) {
    for (const raw of root.buckets) {
      const b = normalizeBucket(raw, classifyWindow(raw, nowMs), nowMs);
      if (!b) continue;
      const { poolKey, poolLabel } = classifyPool('', '', raw.bucketId || raw.id, raw.displayName);
      putBucket(ensure(poolKey, poolLabel), b);
    }
  }
  if (map.size === 0) {
    const configs = statusPayload?.userStatus?.cascadeModelConfigData?.clientModelConfigs
      || (root.models && typeof root.models === 'object' ? Object.entries(root.models).map(([k, v]: [string, any]) => ({ label: v?.displayName || k, quotaInfo: v?.quotaInfo })) : []);
    for (const c of Array.isArray(configs) ? configs : []) {
      const b = normalizeBucket(c?.quotaInfo, classifyWindow(c?.quotaInfo, nowMs), nowMs);
      if (!b) continue;
      const { poolKey, poolLabel } = classifyPool(c?.label || c?.modelOrAlias?.model || '', '', '', '');
      putBucket(ensure(poolKey, poolLabel), b);
    }
  }
  const order = ['Gemini', 'Claude & GPT', 'Gemini 4 Argon', 'Argon', 'Gemini 4 Carbon', 'Carbon'];
  return [...map.values()].sort((a, b) => {
    const ia = order.indexOf(a.poolKey);
    const ib = order.indexOf(b.poolKey);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.poolLabel.localeCompare(b.poolLabel);
  });
}

export function applyEstimatedResets(pools: AiQuotaPool[], isActive: boolean, nowMs = Date.now()): AiQuotaPool[] {
  const upd = (b: AiQuotaBucket | null): AiQuotaBucket | null => {
    if (!b) return null;
    if (!isActive && b.resetAt && b.resetAt <= nowMs) {
      return { ...b, remainingPct: 100, usedPct: 0, estimatedReset: true };
    }
    return { ...b, estimatedReset: false };
  };
  return pools.map(p => ({ ...p, fiveHour: upd(p.fiveHour), weekly: upd(p.weekly) }));
}

export function computeTightestPct(pools: AiQuotaPool[]): number | null {
  let min: number | null = null;
  for (const p of pools) {
    for (const b of [p.fiveHour, p.weekly]) {
      if (!b) continue;
      min = min === null ? b.remainingPct : Math.min(min, b.remainingPct);
    }
  }
  return min;
}
