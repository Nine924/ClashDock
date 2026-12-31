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
  enableGroups?: string[];
  autoGroupRatio?: number;
}

export interface ProviderPricingData {
  siteUrl: string;
  siteType?: 'newapi' | 'sub2api' | 'unknown';
  pricingNote?: string | null;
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
  [/gpt-4\.1|gpt-4o/i, { inputPer1M: 2, outputPer1M: 8, cacheReadPer1M: 0.5, cacheWritePer1M: 2 }],
  [/gemini-4-carbon/i, { inputPer1M: 4, outputPer1M: 20, cacheReadPer1M: 0.2, cacheWritePer1M: 2 }],
  [/gemini-4-neon/i, { inputPer1M: 3, outputPer1M: 15, cacheReadPer1M: 0.15, cacheWritePer1M: 3 }],
  [/gemini-4-hydrogen|gemini-helium/i, { inputPer1M: 1.5, outputPer1M: 7.5, cacheReadPer1M: 0.075, cacheWritePer1M: 1.5 }],
  [/gemini-.*pro/i, { inputPer1M: 1.25, outputPer1M: 10, cacheReadPer1M: 0.125, cacheWritePer1M: 1.25 }],
  [/gemini-.*flash/i, { inputPer1M: 0.3, outputPer1M: 2.5, cacheReadPer1M: 0.03, cacheWritePer1M: 0.3 }],
  [/claude-.*opus/i, { inputPer1M: 15, outputPer1M: 75, cacheReadPer1M: 1.5, cacheWritePer1M: 18.75 }],
  [/claude-.*sonnet/i, { inputPer1M: 3, outputPer1M: 15, cacheReadPer1M: 0.3, cacheWritePer1M: 3.75 }],
  [/claude-.*haiku/i, { inputPer1M: 0.8, outputPer1M: 4, cacheReadPer1M: 0.08, cacheWritePer1M: 1 }],
  [/deepseek-r1|deepseek-reasoner/i, { inputPer1M: 0.55, outputPer1M: 2.19, cacheReadPer1M: 0.14, cacheWritePer1M: 0.55 }],
  [/deepseek/i, { inputPer1M: 0.27, outputPer1M: 1.1, cacheReadPer1M: 0.07, cacheWritePer1M: 0.27 }]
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
    const enableGroups = Array.isArray(row?.enable_groups) ? row.enable_groups.map((x: any) => String(x || '').trim()).filter(Boolean) : [];
    const pricedRatios = enableGroups.map((g: string) => Number(gr[g])).filter((n: number) => Number.isFinite(n) && n > 0);
    const autoGroupRatio = pricedRatios.length > 0
      ? Number((pricedRatios.reduce((a: number, b: number) => a + b, 0) / pricedRatios.length).toFixed(4))
      : undefined;
    const meta = enableGroups.length ? { enableGroups, autoGroupRatio } : {};
    if (Number(row.quota_type) === 1 && Number(row.model_price) > 0) {
      models.set(name, { inputPer1M: 0, outputPer1M: 0, cacheReadPer1M: 0, cacheWritePer1M: 0, fixedPerCall: Number(row.model_price), ...meta });
      continue;
    }
    const tiered = row.billing_mode === 'tiered_expr' ? parseTieredExpr(String(row.billing_expr || '')) : null;
    if (tiered) { models.set(name, { ...tiered, ...meta }); continue; }
    const mr = Number(row.model_ratio) || 0;
    if (mr <= 0) continue;
    const in1 = mr * 2;
    const out1 = in1 * (Number(row.completion_ratio) || 1);
    const cr = Number(row.cache_ratio) > 0 ? in1 * Number(row.cache_ratio) : in1 * 0.1;
    models.set(name, { inputPer1M: in1, outputPer1M: out1, cacheReadPer1M: cr, cacheWritePer1M: in1, ...meta });
  }
  return { siteUrl, siteType: 'newapi', pricingNote: null, siteCnyRate, quotaPerUnit, groups, models };
}

function toPer1M(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 0.01 ? n * 1_000_000 : n;
}

export function parseSub2ApiPricing(publicJson: any, plazaJson: any, fallbackOrigin: string): ProviderPricingData {
  const d = publicJson?.data || publicJson || {};
  const rawBase = String(d.api_base_url || '').trim();
  const siteUrl = /^https?:\/\//i.test(rawBase) ? rawBase.replace(/\/+$/, '') : fallbackOrigin;
  const plaza = plazaJson?.data || plazaJson || {};
  const rawGroups: any[] = Array.isArray(plaza?.groups) ? plaza.groups : [];
  const grpMap = new Map<string, CodexApiGroupOption>();
  const modelRatios = new Map<string, { rate: CodexModelRate; groups: string[]; ratios: number[] }>();
  for (const g of rawGroups) {
    const gName = String(g?.name || '').trim();
    const gRatio = Number(g?.user_rate_multiplier ?? g?.rate_multiplier);
    const validRatio = Number.isFinite(gRatio) && gRatio > 0 ? gRatio : 1;
    if (gName && !grpMap.has(gName)) {
      grpMap.set(gName, { name: gName, ratio: validRatio, desc: String(g?.description || g?.platform || '').trim() || undefined });
    }
    for (const m of Array.isArray(g?.models) ? g.models : []) {
      const mName = String(m?.name || '').trim().toLowerCase();
      if (!mName) continue;
      const p = m?.pricing || null;
      const op = m?.official_pricing || null;
      const perReq = Number(p?.per_request_price);
      const in1 = toPer1M(op?.input_price ?? p?.input_price);
      const out1 = toPer1M(op?.output_price ?? p?.output_price);
      const cr1 = toPer1M(op?.cache_read_price ?? p?.cache_read_price) || (in1 > 0 ? in1 * 0.1 : 0);
      const cc1 = toPer1M(op?.cache_write_price ?? p?.cache_write_price) || in1;
      let rate: CodexModelRate | null = null;
      if (Number.isFinite(perReq) && perReq > 0 && in1 <= 0 && out1 <= 0) {
        rate = { inputPer1M: 0, outputPer1M: 0, cacheReadPer1M: 0, cacheWritePer1M: 0, fixedPerCall: perReq };
      } else if (in1 > 0 || out1 > 0) {
        rate = { inputPer1M: in1, outputPer1M: out1 || in1 * 4, cacheReadPer1M: cr1, cacheWritePer1M: cc1 };
      }
      if (!rate) continue;
      let entry = modelRatios.get(mName);
      if (!entry) { entry = { rate, groups: [], ratios: [] }; modelRatios.set(mName, entry); }
      if (gName && !entry.groups.includes(gName)) { entry.groups.push(gName); entry.ratios.push(validRatio); }
    }
  }
  const groups = [...grpMap.values()].sort((a, b) => a.ratio - b.ratio || a.name.localeCompare(b.name));
  const models = new Map<string, CodexModelRate>();
  for (const [k, e] of modelRatios) {
    const autoGroupRatio = e.ratios.length ? Number((e.ratios.reduce((a, b) => a + b, 0) / e.ratios.length).toFixed(4)) : undefined;
    models.set(k, e.groups.length ? { ...e.rate, enableGroups: e.groups, autoGroupRatio } : e.rate);
  }
  const pricingNote = models.size > 0
    ? 'Sub2API 模型广场定价（站内人民币换算比例需手动填写）'
    : (d.model_plaza_enabled && d.model_plaza_require_auth
      ? 'Sub2API 已开启模型广场登录限制，无法免登录拉取倍率与汇率'
      : 'Sub2API 未公开价格表与人民币汇率，请手动填写倍率与换算比例');
  return { siteUrl, siteType: 'sub2api', pricingNote, siteCnyRate: 0, quotaPerUnit: 500_000, groups, models };
}

export function lookupCodexModelRate(model: string, table: Map<string, CodexModelRate>): CodexModelRate {
  const k = String(model || '').trim().toLowerCase();
  const exact = table.get(k);
  if (exact) return exact;
  for (const [mk, r] of table) if (k && (k.startsWith(mk) || mk.startsWith(k))) return r;
  for (const [re, r] of FALLBACK_RATES) if (re.test(k)) return r;
  return { inputPer1M: 2, outputPer1M: 10, cacheReadPer1M: 0.2, cacheWritePer1M: 2.5 };
}

export function resolveModelGroupRatio(
  model: string,
  table: Map<string, CodexModelRate>,
  fallbackRatio: number,
  useAutoGroup = false
): number {
  if (useAutoGroup) {
    const rate = lookupCodexModelRate(model, table);
    if (typeof rate.autoGroupRatio === 'number' && rate.autoGroupRatio > 0) return rate.autoGroupRatio;
  }
  return Math.max(0.001, fallbackRatio || 1);
}

export function priceCodexTurn(
  model: string,
  u: { inputTokens: number; cachedInputTokens: number; cacheWriteTokens: number; outputTokens: number },
  table: Map<string, CodexModelRate>,
  groupRatio: number,
  useAutoGroup = false
): number {
  const rate = lookupCodexModelRate(model, table);
  const mult = resolveModelGroupRatio(model, table, groupRatio, useAutoGroup);
  if (rate.fixedPerCall && rate.fixedPerCall > 0) return rate.fixedPerCall * mult;
  const isLong = Boolean(rate.longThreshold && u.inputTokens > rate.longThreshold);
  const inR = isLong ? (rate.longInputPer1M ?? rate.inputPer1M) : rate.inputPer1M;
  const outR = isLong ? (rate.longOutputPer1M ?? rate.outputPer1M) : rate.outputPer1M;
  const crR = isLong ? (rate.longCacheReadPer1M ?? rate.cacheReadPer1M) : rate.cacheReadPer1M;
  const ccR = isLong ? (rate.longCacheWritePer1M ?? rate.cacheWritePer1M) : rate.cacheWritePer1M;
  const uncached = Math.max(0, u.inputTokens - u.cachedInputTokens - u.cacheWriteTokens);
  return ((uncached * inR + u.cachedInputTokens * crR + u.cacheWriteTokens * ccR + u.outputTokens * outR) / 1_000_000) * mult;
}
