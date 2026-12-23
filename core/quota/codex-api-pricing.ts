import type { CodexApiGroupOption } from '../../shared/types';

export interface CodexModelRate {
  inputPer1M: number;
  outputPer1M: number;
  cacheReadPer1M: number;
  cacheWritePer1M: number;
  longThreshold?: number;
  longInputPer1M?: number;
  longOutputPer1M?: number;
  longCacheReadPer1M?: number;
  longCacheWritePer1M?: number;
  fixedPerCall?: number;
}

export interface ProviderPricingData {
  siteUrl: string;
  siteCnyRate: number;
  quotaPerUnit: number;
  groups: CodexApiGroupOption[];
  models: Map<string, CodexModelRate>;
}

const FALLBACK_RATES: Array<[RegExp, CodexModelRate]> = [
  [/gpt-6\.3|gpt-6-astra/i, { inputPer1M: 8, outputPer1M: 40, cacheReadPer1M: 0.4, cacheWritePer1M: 10 }],
  [/gpt-6-sol|gpt-6-luna|gpt-6/i, { inputPer1M: 2, outputPer1M: 10, cacheReadPer1M: 0.2, cacheWritePer1M: 2.5 }],
  [/gpt-5.*mini|o4-mini|codex-mini/i, { inputPer1M: 0.25, outputPer1M: 2, cacheReadPer1M: 0.025, cacheWritePer1M: 0.25 }],
  [/gpt-5|o3/i, { inputPer1M: 1.25, outputPer1M: 10, cacheReadPer1M: 0.125, cacheWritePer1M: 1.25 }],
  [/gpt-4\.1-mini/i, { inputPer1M: 0.4, outputPer1M: 1.6, cacheReadPer1M: 0.1, cacheWritePer1M: 0.4 }],
  [/gpt-4\.1|gpt-4o/i, { inputPer1M: 2, outputPer1M: 8, cacheReadPer1M: 0.5, cacheWritePer1M: 2 }]
];

function extractCoef(expr: string, sym: string): number {
  const m = expr.match(new RegExp(`\\b${sym}\\s*\\*\\s*([0-9]+(?:\\.[0-9]+)?)`));
  return m ? Number(m[1]) || 0 : 0;
}

function parseTieredExpr(expr: string): CodexModelRate | null {
  if (!expr || !/\bp\s*\*/.test(expr)) return null;
  const tiers = [...expr.matchAll(/tier\("[^"]+",\s*([^)]+)\)/g)].map(m => m[1]);
  const shortExpr = tiers[0] || expr;
  const in1 = extractCoef(shortExpr, 'p');
  const out1 = extractCoef(shortExpr, 'c');
  if (in1 <= 0 && out1 <= 0) return null;
  const cr1 = extractCoef(shortExpr, 'cr') || in1 * 0.1;
  const cc1 = extractCoef(shortExpr, 'cc') || in1;
  const rate: CodexModelRate = { inputPer1M: in1, outputPer1M: out1, cacheReadPer1M: cr1, cacheWritePer1M: cc1 };
  const thr = expr.match(/len\s*<=\s*([0-9]+)/);
  if (thr && tiers[1]) {
    rate.longThreshold = Number(thr[1]) || 0;
    rate.longInputPer1M = extractCoef(tiers[1], 'p') || in1;
    rate.longOutputPer1M = extractCoef(tiers[1], 'c') || out1;
    rate.longCacheReadPer1M = extractCoef(tiers[1], 'cr') || cr1;
    rate.longCacheWritePer1M = extractCoef(tiers[1], 'cc') || cc1;
  }
  return rate;
}

export function parseNewApiPricing(pricingJson: any, statusJson: any, fallbackOrigin: string): ProviderPricingData {
  const sd = statusJson?.data || statusJson || {};
  const siteUrl = /^https?:\/\//i.test(String(sd.server_address || '')) ? String(sd.server_address).replace(/\/+$/, '') : fallbackOrigin;
  const siteCnyRate = Number(sd.price) > 0 ? Number(sd.price) : 0;
  const quotaPerUnit = Number(sd.quota_per_unit) > 0 ? Number(sd.quota_per_unit) : 500_000;
  const gr = pricingJson?.group_ratio || {};
  const ug = pricingJson?.usable_group || {};
  const groups: CodexApiGroupOption[] = Object.entries(gr)
    .filter(([, v]) => Number.isFinite(Number(v)) && Number(v) > 0)
    .map(([name, v]) => ({ name, ratio: Number(v), desc: typeof ug[name] === 'string' ? ug[name] : undefined }))
    .sort((a, b) => a.ratio - b.ratio || a.name.localeCompare(b.name));
  const models = new Map<string, CodexModelRate>();
  for (const row of Array.isArray(pricingJson?.data) ? pricingJson.data : []) {
    const name = String(row?.model_name || '').trim().toLowerCase();
    if (!name) continue;
    if (Number(row.quota_type) === 1 && Number(row.model_price) > 0) {
      models.set(name, { inputPer1M: 0, outputPer1M: 0, cacheReadPer1M: 0, cacheWritePer1M: 0, fixedPerCall: Number(row.model_price) });
      continue;
    }
    const tiered = row.billing_mode === 'tiered_expr' ? parseTieredExpr(String(row.billing_expr || '')) : null;
    if (tiered) { models.set(name, tiered); continue; }
    const mr = Number(row.model_ratio) || 0;
    if (mr <= 0) continue;
    const in1 = mr * 2;
    const out1 = in1 * (Number(row.completion_ratio) || 1);
    const cr = Number(row.cache_ratio) > 0 ? in1 * Number(row.cache_ratio) : in1 * 0.1;
    models.set(name, { inputPer1M: in1, outputPer1M: out1, cacheReadPer1M: cr, cacheWritePer1M: in1 });
  }
  return { siteUrl, siteCnyRate, quotaPerUnit, groups, models };
}

export function lookupCodexModelRate(model: string, table: Map<string, CodexModelRate>): CodexModelRate {
  const k = String(model || '').trim().toLowerCase();
  const exact = table.get(k);
  if (exact) return exact;
  for (const [mk, r] of table) if (k && (k.startsWith(mk) || mk.startsWith(k))) return r;
  for (const [re, r] of FALLBACK_RATES) if (re.test(k)) return r;
  return { inputPer1M: 2, outputPer1M: 10, cacheReadPer1M: 0.2, cacheWritePer1M: 2.5 };
}

export function priceCodexTurn(
  model: string,
  u: { inputTokens: number; cachedInputTokens: number; cacheWriteTokens: number; outputTokens: number },
  table: Map<string, CodexModelRate>,
  groupRatio: number
): number {
  const rate = lookupCodexModelRate(model, table);
  const mult = Math.max(0.001, groupRatio || 1);
  if (rate.fixedPerCall && rate.fixedPerCall > 0) return rate.fixedPerCall * mult;
  const isLong = Boolean(rate.longThreshold && u.inputTokens > rate.longThreshold);
  const inR = isLong ? (rate.longInputPer1M ?? rate.inputPer1M) : rate.inputPer1M;
  const outR = isLong ? (rate.longOutputPer1M ?? rate.outputPer1M) : rate.outputPer1M;
  const crR = isLong ? (rate.longCacheReadPer1M ?? rate.cacheReadPer1M) : rate.cacheReadPer1M;
  const ccR = isLong ? (rate.longCacheWritePer1M ?? rate.cacheWritePer1M) : rate.cacheWritePer1M;
  const uncached = Math.max(0, u.inputTokens - u.cachedInputTokens - u.cacheWriteTokens);
  return ((uncached * inR + u.cachedInputTokens * crR + u.cacheWriteTokens * ccR + u.outputTokens * outR) / 1_000_000) * mult;
}
