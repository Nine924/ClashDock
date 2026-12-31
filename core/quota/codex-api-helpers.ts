import type { ApiClientSource, ApiDisplayUnit, ApiProviderSettings, ApiProviderSummary, CodexApiDailyStat, CodexApiModelStat, CodexApiScope, CodexApiSnapshot, CodexApiSourceStat, DshProviderOption, MonitorConfig, PassiveFingerprintSummary } from '../../shared/types';
import { todayKey } from '../store';
import { priceCodexTurn, resolveModelGroupRatio, type ProviderPricingData } from './codex-api-pricing';
import type { DshProviderInfo } from './dsh-api-reader';
import type { DiscoveredApiProvider, MultiApiDiscoveryResult } from './multi-api-discovery';

export interface ResolvedProviderRuntime {
  enabled: boolean;
  group: string;
  customRatio: number | null;
  autoGroupMode: boolean;
  effectiveGroup: string;
  effectiveGroupRatio: number;
  siteCnyRate: number;
  effectiveCnyRate: number;
  remoteBalanceEnabled: boolean;
}

export function normalizeApiScope(raw: unknown): CodexApiScope {
  if (raw === 'dsh_only' || raw === 'codex_only' || raw === 'all_sessions') return raw;
  return 'provider_only';
}

export function normalizeDisplayUnit(monCfg: MonitorConfig): ApiDisplayUnit {
  if (monCfg.codexApiDisplayUnit === 'site' || monCfg.codexApiDisplayUnit === 'cny') return monCfg.codexApiDisplayUnit;
  return monCfg.codexApiCurrency === 'usd' ? 'site' : 'cny';
}

export function resolveProviderRuntime(
  monCfg: MonitorConfig,
  p: DiscoveredApiProvider,
  pricing: ProviderPricingData | null,
  inferredGroupRatio?: number | null
): ResolvedProviderRuntime {
  const prof: ApiProviderSettings | undefined = monCfg.codexApiProfiles?.[p.key];
  const enabled = prof?.enabled !== false;
  const legacyGroup = p.isPrimary ? (monCfg.codexApiGroup || '') : '';
  const legacyRatio = p.isPrimary ? monCfg.codexApiGroupRatio : null;
  const legacyCny = p.isPrimary ? monCfg.codexApiCnyRate : 0;
  const legacyRemote = p.isPrimary ? Boolean(monCfg.codexApiRemoteBalanceEnabled) : false;

  const group = prof?.group !== undefined ? prof.group : legacyGroup;
  const rawRatio = prof?.groupRatio !== undefined ? prof.groupRatio : (prof?.group !== undefined ? null : legacyRatio);
  const customRatio = (typeof rawRatio === 'number' && rawRatio >= 0 && Number.isFinite(rawRatio) && rawRatio !== null)
    ? (rawRatio > 0 ? rawRatio : null)
    : null;
  const groups = pricing?.groups || [];
  const autoGroupMode = !customRatio && group === 'auto';
  const selGrp = groups.find(g => g.name === group) || groups.find(g => g.name === 'default') || groups[0];
  const validInferred = typeof inferredGroupRatio === 'number' && Number.isFinite(inferredGroupRatio) && inferredGroupRatio > 0 ? inferredGroupRatio : null;
  const effectiveGroupRatio = customRatio ?? (selGrp?.ratio || validInferred || 1);
  const effectiveGroup = customRatio ? '自定义' : autoGroupMode ? '自动按模型' : (selGrp?.name || (validInferred ? '接口实测倍率' : 'default'));

  const siteCnyRate = pricing?.siteCnyRate || 0;
  const rawCny = prof?.cnyRate !== undefined ? prof.cnyRate : legacyCny;
  const customCny = Number(rawCny) > 0 ? Number(rawCny) : 0;
  const effectiveCnyRate = customCny > 0 ? customCny : (siteCnyRate > 0 ? siteCnyRate : 7.2);
  const remoteBalanceEnabled = prof?.remoteBalanceEnabled !== undefined ? Boolean(prof.remoteBalanceEnabled) : legacyRemote;

  return {
    enabled, group, customRatio, autoGroupMode,
    effectiveGroup, effectiveGroupRatio,
    siteCnyRate, effectiveCnyRate, remoteBalanceEnabled
  };
}

export interface GenericTurn {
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

export interface SnapshotBuildArgs {
  monCfg: MonitorConfig;
  discovery: MultiApiDiscoveryResult;
  codexTurns: GenericTurn[];
  dshTurns: GenericTurn[];
  dshProvidersRaw: DshProviderInfo[];
  pricingMap: Map<string, { data: ProviderPricingData | null; at: number }>;
  balanceMap: Map<string, { res: { balanceUsd: number | null; totalUsd: number | null; usedUsd: number | null; inferredGroupRatio?: number | null; error: string | null }; at: number }>;
  resolveKey: (p: DiscoveredApiProvider) => { key: string; source: CodexApiSnapshot['keySource'] };
  lastError: string | null;
}

const r5 = (n: number) => Number(n.toFixed(5));
const r4 = (n: number | null) => (n !== null && Number.isFinite(n) ? Number(n.toFixed(4)) : null);

function matchTurnProvider(t: GenericTurn, list: DiscoveredApiProvider[]): DiscoveredApiProvider | null {
  for (const p of list) {
    if (t.source === 'codex' && p.codexProviderIds.includes(t.provider)) return p;
    if (t.source === 'dsh' && p.dshProviderIds.includes(t.provider)) return p;
  }
  return null;
}

function normModelCore(m: string): string {
  return m.toLowerCase().replace(/^[^/]+\//, '').replace(/-(?:20\d{2}[-]?\d{2}[-]?\d{2}|latest|preview|exp|beta|v\d+.*)$/i, '').trim();
}
function isModelMismatch(req?: string, ret?: string): boolean {
  if (!req || !ret || req === 'unknown' || ret === 'unknown') return false;
  const a = normModelCore(req), b = normModelCore(ret);
  if (!a || !b || a === b || a.includes(b) || b.includes(a)) return false;
  return true;
}
function isReasoningModelName(m: string): boolean {
  return /(?:^|[-/])(o1|o3|o4|r1|reasoner|thinking|gpt-5|gpt-6|gemini-3|gemini-4|claude-.*(opus|sonnet-4|3-7|3\.7))/i.test(m);
}

export function buildMultiApiSnapshot(args: SnapshotBuildArgs): CodexApiSnapshot {
  const { monCfg, discovery, codexTurns, dshTurns, dshProvidersRaw, pricingMap, balanceMap, resolveKey, lastError } = args;
  const scope = normalizeApiScope(monCfg.codexApiScope);
  const displayUnit = normalizeDisplayUnit(monCfg);
  const today = todayKey();
  const monthPrefix = today.slice(0, 7);
  const allRawTurns = [...codexTurns, ...dshTurns];

  const rtByKey = new Map<string, { prov: DiscoveredApiProvider; rt: ResolvedProviderRuntime; pricing: ProviderPricingData | null; pricingAt: number }>();
  for (const p of discovery.providers) {
    const pe = pricingMap.get(p.origin);
    const balRatio = balanceMap.get(p.key)?.res.inferredGroupRatio ?? null;
    rtByKey.set(p.key, { prov: p, rt: resolveProviderRuntime(monCfg, p, pe?.data || null, balRatio), pricing: pe?.data || null, pricingAt: pe?.at || 0 });
  }

  const provSummaries: ApiProviderSummary[] = discovery.providers.map(p => {
    const info = rtByKey.get(p.key)!;
    const { rt, pricing, pricingAt } = info;
    const table = pricing?.models || new Map();
    const balEntry = rt.remoteBalanceEnabled ? balanceMap.get(p.key) : undefined;
    const kInfo = rt.remoteBalanceEnabled ? resolveKey(p) : { key: '', source: 'none' as const };
    let tUsd = 0, tTok = 0, tReq = 0, mUsd = 0, totUsd = 0, totTok = 0, totReq = 0, sinceBal = 0;
    let lastAt: number | null = null;
    let lastModel = '';
    for (const t of allRawTurns) {
      if (scope === 'dsh_only' && t.source !== 'dsh') continue;
      if (scope === 'codex_only' && t.source !== 'codex') continue;
      const hit = (t.source === 'codex' && p.codexProviderIds.includes(t.provider)) || (t.source === 'dsh' && p.dshProviderIds.includes(t.provider));
      if (!hit) continue;
      const cost = priceCodexTurn(t.model, t, table, rt.effectiveGroupRatio, rt.autoGroupMode);
      totUsd += cost; totTok += t.totalTokens; totReq += 1;
      if (lastAt === null || t.ts >= lastAt) {
        lastAt = t.ts;
        if (t.model && t.model !== 'unknown') lastModel = t.model;
      }
      if (balEntry?.at && t.ts > balEntry.at) sinceBal += cost;
      if (t.date === today) { tUsd += cost; tTok += t.totalTokens; tReq += 1; }
      if (t.date.startsWith(monthPrefix)) mUsd += cost;
    }
    const offBal = rt.remoteBalanceEnabled ? (balEntry?.res.balanceUsd ?? null) : null;
    const estBal = offBal !== null ? Math.max(0, offBal - sinceBal) : null;
    const offTot = rt.remoteBalanceEnabled ? (balEntry?.res.totalUsd ?? null) : null;
    const offUsed = rt.remoteBalanceEnabled ? (balEntry?.res.usedUsd ?? null) : null;
    const rate = rt.effectiveCnyRate;
    const fallbackModel = (scope === 'dsh_only' && !p.dshProviderIds.length) || (scope === 'codex_only' && !p.codexProviderIds.length) ? '' : p.activeModel;
    return {
      key: p.key, name: p.name, origin: p.origin, baseUrl: p.baseUrl,
      siteUrl: pricing?.siteUrl || p.origin, activeModel: lastModel || fallbackModel,
      clients: p.clients, codexProviderIds: p.codexProviderIds, dshProviderIds: p.dshProviderIds,
      enabled: rt.enabled, isManual: Boolean(p.isManual), pricingSyncedAt: pricingAt || null, pricingCount: table.size,
      siteType: pricing?.siteType || 'unknown', pricingNote: pricing?.pricingNote || null,
      siteCnyRate: rt.siteCnyRate, effectiveCnyRate: rate,
      availableGroups: pricing?.groups || [], effectiveGroup: rt.effectiveGroup,
      effectiveGroupRatio: rt.effectiveGroupRatio, autoGroupMode: rt.autoGroupMode,
      envKeyName: p.envKeyNames[0] || '', keySource: kInfo.source, hasApiKey: Boolean(kInfo.key),
      remoteBalanceEnabled: rt.remoteBalanceEnabled,
      officialBalanceUsd: r4(offBal), officialBalanceCny: r4(offBal !== null ? offBal * rate : null),
      officialTotalUsd: r4(offTot), officialTotalCny: r4(offTot !== null ? offTot * rate : null),
      officialUsedUsd: r4(offUsed), officialUsedCny: r4(offUsed !== null ? offUsed * rate : null),
      estimatedBalanceUsd: r4(estBal), estimatedBalanceCny: r4(estBal !== null ? estBal * rate : null),
      balanceSyncedAt: rt.remoteBalanceEnabled && balEntry?.at ? balEntry.at : null,
      balanceError: rt.remoteBalanceEnabled ? (balEntry?.res.error || null) : null,
      todayCostUsd: r5(tUsd), todayCostCny: r5(tUsd * rate), todayTokens: tTok, todayRequests: tReq,
      monthCostUsd: r5(mUsd), monthCostCny: r5(mUsd * rate),
      totalCostUsd: r5(totUsd), totalCostCny: r5(totUsd * rate), totalTokens: totTok, totalRequests: totReq,
      lastTurnAt: lastAt
    };
  });

  const reqKey = (monCfg.codexApiActiveProvider || '').trim();
  const activeKey = provSummaries.length === 1
    ? provSummaries[0].key
    : reqKey === '__all__'
      ? '__all__'
      : (provSummaries.some(p => p.key === reqKey) ? reqKey : (discovery.primaryKey || provSummaries[0]?.key || '__all__'));
  const activeProv = activeKey === '__all__' ? null : provSummaries.find(p => p.key === activeKey) || null;
  const activeSet = new Set(activeProv ? [activeProv.key] : provSummaries.filter(p => p.enabled).map(p => p.key));
  const primaryInfo = discovery.primaryKey ? rtByKey.get(discovery.primaryKey) : undefined;
  const emptyTable = new Map();

  const dayMap = new Map<string, CodexApiDailyStat>();
  const modelMap = new Map<string, CodexApiModelStat & { _src: Set<ApiClientSource>; _mm: number }>();
  const makeSrc = (id: ApiClientSource, cfgd: boolean, pid: string, pname: string): CodexApiSourceStat => ({
    id, label: id === 'codex' ? 'Codex' : id === 'dsh' ? 'DeepSeek Harness' : id, shortLabel: id === 'codex' ? 'Codex' : id === 'dsh' ? 'DSH' : id,
    configured: cfgd, providerId: pid, providerName: pname,
    todayRequests: 0, todayTokens: 0, todayCostUsd: 0, todayCostCny: 0, monthCostUsd: 0, monthCostCny: 0, totalRequests: 0, totalTokens: 0, totalCostUsd: 0, totalCostCny: 0
  });
  const srcMap = new Map<ApiClientSource, CodexApiSourceStat>();
  for (const ps of provSummaries) {
    if (!activeSet.has(ps.key)) continue;
    if (ps.codexProviderIds.length && !srcMap.has('codex')) srcMap.set('codex', makeSrc('codex', true, ps.codexProviderIds[0], ps.name));
    if (ps.dshProviderIds.length && !srcMap.has('dsh')) srcMap.set('dsh', makeSrc('dsh', true, ps.dshProviderIds[0], ps.name));
  }

  let todayUsd = 0, todayCny = 0, todayTokens = 0, todayRequests = 0;
  let monthUsd = 0, monthCny = 0, monthTokens = 0, totalUsd = 0, totalCny = 0, totalTokens = 0, totalRequests = 0;
  let sumIn = 0, sumCached = 0, sumOut = 0, sumReason = 0;
  let lastTurnAt: number | null = null;

  for (const t of allRawTurns) {
    const mp = matchTurnProvider(t, discovery.providers);
    if (!mp) continue;
    if (scope !== 'all_sessions' && !activeSet.has(mp.key)) continue;
    const info = rtByKey.get(mp.key);
    const table = info?.pricing?.models || primaryInfo?.pricing?.models || emptyTable;
    const ratio = info ? resolveModelGroupRatio(t.model, table, info.rt.effectiveGroupRatio, info.rt.autoGroupMode) : 1;
    const costUsd = info ? priceCodexTurn(t.model, t, table, info.rt.effectiveGroupRatio, info.rt.autoGroupMode) : priceCodexTurn(t.model, t, table, 1, false);
    const rate = info ? info.rt.effectiveCnyRate : 7.2;
    const costCny = costUsd * rate;
    const isToday = t.date === today, isMonth = t.date.startsWith(monthPrefix);
    let s = srcMap.get(t.source);
    if (!s) { s = makeSrc(t.source, false, t.provider, mp?.name || t.provider || t.source); srcMap.set(t.source, s); }
    s.totalRequests += 1; s.totalTokens += t.totalTokens; s.totalCostUsd += costUsd; s.totalCostCny = (s.totalCostCny || 0) + costCny;
    if (isToday) { s.todayRequests += 1; s.todayTokens += t.totalTokens; s.todayCostUsd += costUsd; s.todayCostCny = (s.todayCostCny || 0) + costCny; }
    if (isMonth) { s.monthCostUsd += costUsd; s.monthCostCny = (s.monthCostCny || 0) + costCny; }
    if (scope === 'dsh_only' && t.source !== 'dsh') continue;
    if (scope === 'codex_only' && t.source !== 'codex') continue;
    totalUsd += costUsd; totalCny += costCny; totalTokens += t.totalTokens; totalRequests += 1;
    sumIn += t.inputTokens; sumCached += t.cachedInputTokens; sumOut += t.outputTokens; sumReason += t.reasoningTokens;
    if (lastTurnAt === null || t.ts > lastTurnAt) lastTurnAt = t.ts;
    if (isToday) { todayUsd += costUsd; todayCny += costCny; todayTokens += t.totalTokens; todayRequests += 1; }
    if (isMonth) { monthUsd += costUsd; monthCny += costCny; monthTokens += t.totalTokens; }
    const d = dayMap.get(t.date) || { date: t.date, requests: 0, totalTokens: 0, costUsd: 0, costCny: 0 };
    d.requests += 1; d.totalTokens += t.totalTokens; d.costUsd += costUsd; d.costCny = (d.costCny || 0) + costCny;
    dayMap.set(t.date, d);
    const mk = (activeKey === '__all__' || scope === 'all_sessions') ? `${mp.key}::${t.model}` : t.model;
    const m = modelMap.get(mk) || { model: t.model, providerKey: mp?.key, providerName: mp?.name, requests: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 0, costUsd: 0, costCny: 0, effectiveRatio: ratio, _src: new Set<ApiClientSource>(), _mm: 0 };
    m.requests += 1; m.inputTokens += t.inputTokens; m.cachedInputTokens += t.cachedInputTokens; m.cacheWriteTokens += t.cacheWriteTokens;
    m.outputTokens += t.outputTokens; m.reasoningTokens += t.reasoningTokens; m.totalTokens += t.totalTokens; m.costUsd += costUsd; m.costCny = (m.costCny || 0) + costCny; m.effectiveRatio = ratio; m._src.add(t.source);
    if (isModelMismatch(t.requestedModel, t.model)) m._mm += 1;
    modelMap.set(mk, m);
  }

  const daily7d: CodexApiDailyStat[] = [];
  for (let i = 6; i >= 0; i--) {
    const dt = todayKey(new Date(Date.now() - i * 86_400_000));
    const row = dayMap.get(dt);
    daily7d.push(row ? { ...row, costUsd: r5(row.costUsd), costCny: r5(row.costCny || 0) } : { date: dt, requests: 0, totalTokens: 0, costUsd: 0, costCny: 0 });
  }
  let mismatchCount = 0;
  const zeroCacheModels: string[] = [];
  const zeroReasoningModels: string[] = [];
  const modelBreakdown: CodexApiModelStat[] = [...modelMap.values()]
    .sort((a, b) => (b.costCny || 0) - (a.costCny || 0) || b.totalTokens - a.totalTokens)
    .slice(0, 12)
    .map(({ _src, _mm, ...m }) => {
      const notes: string[] = [];
      let st: 'pass' | 'warn' | 'fail' = 'pass';
      if (_mm > 0) {
        mismatchCount += _mm;
        st = 'fail';
        notes.push(`响应模型与请求不一致 (${_mm}次)`);
      }
      if (m.requests >= 4 && m.inputTokens >= 30_000 && m.cachedInputTokens === 0) {
        zeroCacheModels.push(m.model);
        if (st === 'pass') st = 'warn';
        notes.push('长对话零缓存命中（疑似逆向池或无缓存通道）');
      }
      if (isReasoningModelName(m.model) && m.requests >= 3 && m.outputTokens >= 500 && m.reasoningTokens === 0 && _src.has('codex')) {
        zeroReasoningModels.push(m.model);
        if (st === 'pass') st = 'warn';
        notes.push('未检测到 reasoning_tokens（可能未开启或未透传思考链）');
      }
      return { ...m, costUsd: r5(m.costUsd), costCny: r5(m.costCny || 0), sources: [..._src], fpStatus: st, fpNotes: notes };
    });
  const pNotes: string[] = [];
  if (mismatchCount > 0) pNotes.push(`发现 ${mismatchCount} 次请求模型与回传模型不一致`);
  if (zeroCacheModels.length) pNotes.push(`${zeroCacheModels.slice(0, 2).join(' / ')} 长对话缓存命中为 0%`);
  if (zeroReasoningModels.length) pNotes.push(`${zeroReasoningModels.slice(0, 2).join(' / ')} 思考 Token 为 0`);
  if (!pNotes.length && modelBreakdown.length > 0) pNotes.push(`已体检 ${modelBreakdown.length} 个模型：名称一致、缓存与用量字段正常`);
  const passiveFingerprint: PassiveFingerprintSummary = {
    verdict: mismatchCount > 0 ? 'fail' : (zeroCacheModels.length || zeroReasoningModels.length ? 'warn' : 'pass'),
    checkedModels: modelBreakdown.length,
    mismatchCount,
    zeroCacheModels,
    zeroReasoningModels,
    notes: pNotes
  };
  const sources: CodexApiSourceStat[] = [...srcMap.values()].map(s => ({
    ...s, todayCostUsd: r5(s.todayCostUsd), todayCostCny: r5(s.todayCostCny || 0),
    monthCostUsd: r5(s.monthCostUsd), monthCostCny: r5(s.monthCostCny || 0),
    totalCostUsd: r5(s.totalCostUsd), totalCostCny: r5(s.totalCostCny || 0)
  }));
  const dshOptions: DshProviderOption[] = dshProvidersRaw.map(p => ({
    id: p.id, displayName: p.displayName, origin: p.origin, matched: activeProv ? activeProv.dshProviderIds.includes(p.id) : true
  }));

  const refProv = activeProv || provSummaries.find(p => p.enabled) || provSummaries[0] || null;
  const remoteProvs = activeProv
    ? (activeProv.remoteBalanceEnabled ? [activeProv] : [])
    : provSummaries.filter(p => p.enabled && p.remoteBalanceEnabled);
  const balProvs = remoteProvs.filter(p => p.estimatedBalanceUsd !== null || p.officialBalanceUsd !== null);
  const sumOpt = (fn: (p: ApiProviderSummary) => number | null): number | null => {
    const vals = balProvs.map(fn).filter((v): v is number => v !== null && Number.isFinite(v));
    return vals.length ? r4(vals.reduce((a, b) => a + b, 0)) : null;
  };
  const singleRemote = remoteProvs.length === 1 ? remoteProvs[0] : null;
  const aggRemoteOn = remoteProvs.length > 0;
  const aggHasKey = activeProv ? activeProv.hasApiKey : (remoteProvs.length ? remoteProvs.some(p => p.hasApiKey) : provSummaries.some(p => p.hasApiKey));
  const aggBalSyncedAt = balProvs.length ? Math.max(...balProvs.map(p => p.balanceSyncedAt || 0)) || null : null;
  const aggBalErr = singleRemote
    ? (singleRemote.balanceError || (!singleRemote.hasApiKey ? '未检测到 API Key，请在设置中粘贴 Key' : null))
    : (aggRemoteOn && !balProvs.length ? (remoteProvs.map(p => p.balanceError).filter(Boolean).join('；') || (!aggHasKey ? '未检测到 API Key，请在设置中粘贴 Key' : null)) : null);
  return {
    configured: provSummaries.length > 0,
    providerId: activeProv ? (activeProv.codexProviderIds[0] || activeProv.dshProviderIds[0] || activeProv.key) : 'all',
    providerName: activeProv ? activeProv.name : (provSummaries.length > 1 ? `全部 API (${provSummaries.filter(p => p.enabled).length})` : (refProv?.name || 'AI API')),
    baseUrl: activeProv?.baseUrl || refProv?.baseUrl || '',
    siteUrl: activeProv?.siteUrl || refProv?.siteUrl || '',
    activeModel: activeProv?.activeModel || discovery.codexActiveModel || '',
    envKeyName: activeProv?.envKeyName || '',
    keySource: activeProv?.keySource || 'none',
    hasApiKey: aggHasKey,
    remoteBalanceEnabled: aggRemoteOn,
    displayUnit, activeProviderKey: activeKey, providers: provSummaries, hiddenProviders: discovery.hiddenProviders,
    siteCnyRate: activeProv?.siteCnyRate || 0,
    effectiveCnyRate: activeProv?.effectiveCnyRate || (todayUsd > 0 ? Number((todayCny / todayUsd).toFixed(3)) : (totalUsd > 0 ? Number((totalCny / totalUsd).toFixed(3)) : (refProv?.effectiveCnyRate || 7.2))),
    officialBalanceUsd: singleRemote ? singleRemote.officialBalanceUsd : sumOpt(p => p.officialBalanceUsd),
    officialBalanceCny: singleRemote ? singleRemote.officialBalanceCny : sumOpt(p => p.officialBalanceCny),
    officialTotalUsd: singleRemote ? singleRemote.officialTotalUsd : sumOpt(p => p.officialTotalUsd),
    officialTotalCny: singleRemote ? singleRemote.officialTotalCny : sumOpt(p => p.officialTotalCny),
    officialUsedUsd: singleRemote ? singleRemote.officialUsedUsd : sumOpt(p => p.officialUsedUsd),
    officialUsedCny: singleRemote ? singleRemote.officialUsedCny : sumOpt(p => p.officialUsedCny),
    estimatedBalanceUsd: singleRemote ? singleRemote.estimatedBalanceUsd : sumOpt(p => p.estimatedBalanceUsd),
    estimatedBalanceCny: singleRemote ? singleRemote.estimatedBalanceCny : sumOpt(p => p.estimatedBalanceCny),
    balanceSyncedAt: singleRemote ? singleRemote.balanceSyncedAt : aggBalSyncedAt,
    balanceError: aggBalErr,
    pricingSyncedAt: activeProv?.pricingSyncedAt ?? refProv?.pricingSyncedAt ?? null,
    pricingCount: activeProv ? activeProv.pricingCount : provSummaries.reduce((a, p) => a + p.pricingCount, 0),
    siteType: activeProv ? (activeProv.siteType || 'unknown') : 'unknown',
    pricingNote: activeProv ? (activeProv.pricingNote || null) : null,
    availableGroups: activeProv?.availableGroups || [],
    effectiveGroup: activeProv ? activeProv.effectiveGroup : '各渠道独立',
    effectiveGroupRatio: activeProv ? activeProv.effectiveGroupRatio : 1,
    autoGroupMode: activeProv ? activeProv.autoGroupMode : false,
    scope, todayCostUsd: r5(todayUsd), todayCostCny: r5(todayCny), todayTokens, todayRequests,
    monthCostUsd: r5(monthUsd), monthCostCny: r5(monthCny), monthTokens,
    totalCostUsd: r5(totalUsd), totalCostCny: r5(totalCny), totalTokens, totalRequests,
    cacheHitRate: sumIn > 0 ? Math.min(1, sumCached / sumIn) : 0,
    reasoningShare: sumOut > 0 ? Math.min(1, sumReason / sumOut) : 0,
    daily7d, modelBreakdown, sources, dshProviders: dshOptions, passiveFingerprint, lastTurnAt, lastError
  };
}
