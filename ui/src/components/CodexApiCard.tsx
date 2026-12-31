import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Coins, ExternalLink, Fingerprint, Plus, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import type { CodexApiScope, CodexApiSnapshot, FingerprintProbeRequest, FingerprintProbeResult, MonitorConfig } from '@shared/types';
import { fmtApiDisplay, fmtRelTime, resolveApiDisplayUnit } from '../format';
import { ApiFingerprintPanel } from './ApiFingerprintPanel';
import { CodexApiDrawer } from './CodexApiDrawer';
import { CodexApiManager } from './CodexApiManager';

const SCOPE_OPTIONS: Array<{ value: CodexApiScope; label: string; desc: string }> = [
  { value: 'provider_only', label: '本渠道', desc: '当前 API 全客户端' },
  { value: 'dsh_only', label: '仅 DSH', desc: '只看 DeepSeek Harness' },
  { value: 'codex_only', label: '仅 Codex', desc: '只看 Codex 会话' },
  { value: 'all_sessions', label: '全会话', desc: '全部第三方 API（不含官方）' }
];

interface Props {
  api: CodexApiSnapshot;
  config: MonitorConfig;
  onUpdateConfig: (patch: Partial<MonitorConfig>) => Promise<void>;
  onBindKey: (apiKey: string, providerKey?: string) => Promise<void>;
  onUnbindKey: (providerKey?: string) => Promise<void>;
  onProbeFingerprint?: (req: FingerprintProbeRequest) => Promise<FingerprintProbeResult>;
  onOpenUrl: (url: string) => void;
}

export function fmtUsd(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '--';
  return `$${v.toFixed(digits)}`;
}

export function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function CodexApiCard({ api, config, onUpdateConfig, onBindKey, onUnbindKey, onProbeFingerprint, onOpenUrl }: Props) {
  const [showDrawer, setShowDrawer] = useState(false);
  const [showFp, setShowFp] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'config' | 'manage'>('config');
  const [showScopeMenu, setShowScopeMenu] = useState(false);
  const [showProvMenu, setShowProvMenu] = useState(false);
  const [hoverDay, setHoverDay] = useState<number | null>(null);
  const scopeRef = useRef<HTMLDivElement | null>(null);
  const provRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showScopeMenu && !showProvMenu) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (showScopeMenu && scopeRef.current && !scopeRef.current.contains(t)) setShowScopeMenu(false);
      if (showProvMenu && provRef.current && !provRef.current.contains(t)) setShowProvMenu(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [showScopeMenu, showProvMenu]);

  if (!api.configured && api.totalRequests === 0) {
    return (
      <div className="card q-card codex-api-card" style={{ padding: '14px', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700, color: 'var(--text-1)' }}>
            <ShieldCheck size={16} color="var(--emerald)" /> 暂未监测到按量 API 渠道
          </span>
          <button type="button" className="mini-pill" onClick={() => void onUpdateConfig({ codexApiVisible: false })}>关闭此模块</button>
        </div>
        <CodexApiManager api={api} config={config} onUpdateConfig={onUpdateConfig} onUnbindKey={onUnbindKey} />
      </div>
    );
  }

  const unit = resolveApiDisplayUnit(config, api);
  const lowThresh = Math.max(0, Number(config.codexApiLowBalanceUsd) || 2);
  const dailyBudget = Math.max(0, Number(config.codexApiDailyBudgetCny) || 0);
  const balSite = api.remoteBalanceEnabled ? api.estimatedBalanceUsd : null;
  const balCny = api.remoteBalanceEnabled ? api.estimatedBalanceCny : null;
  const balTone = balSite !== null
    ? (balSite <= lowThresh * 0.35 ? 'danger' : balSite <= lowThresh ? 'warn' : '')
    : (dailyBudget > 0 && api.todayCostCny >= dailyBudget ? (api.todayCostCny >= dailyBudget * 1.5 ? 'danger' : 'warn') : '');
  const fmtVal = (cny: number | null | undefined, site: number | null | undefined, digits = 2) => fmtApiDisplay(cny, site, unit, digits);
  const dayVal = (d: { costUsd: number; costCny?: number }) => (unit === 'site' ? d.costUsd : (d.costCny ?? d.costUsd));
  const maxDayCost = Math.max(0.01, ...api.daily7d.map(dayVal));
  const focusDay = hoverDay !== null ? api.daily7d[hoverDay] : api.daily7d[api.daily7d.length - 1];
  const curScopeOpt = SCOPE_OPTIONS.find(o => o.value === api.scope) || SCOPE_OPTIONS[0];
  const provList = api.providers || [];
  const toggleClientScope = (srcId: string) => {
    const target: CodexApiScope = srcId === 'dsh' ? 'dsh_only' : 'codex_only';
    void onUpdateConfig({ codexApiScope: api.scope === target ? 'provider_only' : target });
  };
  const isClientExclusive = (srcId: string) => (api.scope === 'codex_only' && srcId === 'codex') || (api.scope === 'dsh_only' && srcId === 'dsh');
  const isClientMuted = (srcId: string) => (api.scope === 'codex_only' && srcId !== 'codex') || (api.scope === 'dsh_only' && srcId !== 'dsh');

  return (
    <div className={`card q-card codex-api-card ${balTone}`}>
      <div className="api-card-head">
        <div className="api-head-row">
          <div className="api-head-left">
            <span className={`q-dot ${api.hasApiKey || api.totalRequests > 0 ? 'live' : ''}`} />
            <span className="q-prov api" style={{ flex: '0 0 auto' }}>API 按量</span>
              <div className="api-prov-wrap" ref={provRef}>
                <button
                  type="button"
                  className={`api-prov-trigger ${showProvMenu ? 'on' : ''}`}
                  title="点击展开切换或管理监控的 API 来源"
                  onClick={() => { setShowScopeMenu(false); setShowProvMenu(v => !v); }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{api.providerName}</span>
                  <ChevronDown size={11} style={{ flex: '0 0 auto', opacity: 0.78 }} />
                </button>
                {showProvMenu && (
                  <div className="api-prov-menu tabular">
                    {provList.length > 1 && (
                      <button
                        type="button"
                        className={`api-scope-item ${api.activeProviderKey === '__all__' ? 'on' : ''}`}
                        onClick={() => { setShowProvMenu(false); void onUpdateConfig({ codexApiActiveProvider: '__all__' }); }}
                      >
                        <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                          <span>全部 API ({provList.filter(p => p.enabled).length})</span>
                          <span style={{ fontSize: 9.5, color: 'var(--text-3)', fontWeight: 400 }}>汇总已启用渠道消费</span>
                        </span>
                        {api.activeProviderKey === '__all__' && <Check size={12} />}
                      </button>
                    )}
                    {provList.map(p => (
                      <button
                        key={p.key}
                        type="button"
                        className={`api-scope-item ${api.activeProviderKey === p.key ? 'on' : ''}`}
                        onClick={() => { setShowProvMenu(false); void onUpdateConfig({ codexApiActiveProvider: p.key }); }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          <span className={`api-prov-dot ${p.enabled ? '' : 'off'}`} />
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                            <span style={{ fontSize: 9.5, color: 'var(--text-3)', fontWeight: 400 }}>
                              {(p.clients.length ? p.clients.map(c => c === 'dsh' ? 'DSH' : c === 'codex' ? 'Codex' : c).join(' · ') : '手动添加')}{p.enabled ? ` · 累 ${fmtVal(p.totalCostCny, p.totalCostUsd, 2)}` : ' · 已停用'}
                            </span>
                          </span>
                        </span>
                        {api.activeProviderKey === p.key && <Check size={12} style={{ flex: '0 0 auto' }} />}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="api-scope-item"
                      style={{ borderTop: '1px solid var(--glass-border-soft)', marginTop: 2, paddingTop: 6, color: 'var(--cyan)', fontWeight: 700 }}
                      onClick={() => { setShowProvMenu(false); setDrawerTab('manage'); setShowDrawer(true); }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Plus size={12} /> 添加 / 删除 API 渠道</span>
                    </button>
                  </div>
                )}
              </div>
            {api.activeModel && api.activeProviderKey !== '__all__' && (
              <span className="q-tier pro api-model-pill" title={`当前视角最近使用模型：${api.activeModel}（无对话记录时显示配置默认模型）`}>{api.activeModel}</span>
            )}
          </div>
          <div className="api-head-actions">
            {onProbeFingerprint && (
              <button
                className={`q-icon ${showFp ? 'on' : ''}`}
                style={{ position: 'relative' }}
                title={`模型指纹验真（${api.passiveFingerprint?.verdict === 'fail' ? '本地体检发现异常' : api.passiveFingerprint?.verdict === 'warn' ? '本地体检有存疑项' : '点击查看本地体检与主动探针'}）`}
                onClick={() => { setShowDrawer(false); setShowFp(v => !v); }}
              >
                <Fingerprint size={12} />
                {api.passiveFingerprint && api.passiveFingerprint.verdict !== 'pass' && (
                  <span className={`api-fp-dot ${api.passiveFingerprint.verdict}`} />
                )}
              </button>
            )}
            <button className={`q-icon ${showDrawer ? 'on' : ''}`} title="配置该 API 独立倍率、人民币换算比例与提醒" onClick={() => { setShowFp(false); setShowDrawer(v => !v); }}>
              <SlidersHorizontal size={12} />
            </button>
            {api.siteUrl && (
              <button className="q-icon" title={`打开 ${api.providerName} 控制台/充值`} onClick={() => onOpenUrl(api.siteUrl)}>
                <ExternalLink size={12} />
              </button>
            )}
          </div>
        </div>
        <div className="api-head-sub">
          <div className="api-head-meta">
            {(api.sources || []).map(s => {
              const canToggle = s.id === 'codex' || s.id === 'dsh';
              const on = isClientExclusive(s.id), off = isClientMuted(s.id);
              return canToggle ? (
                <button key={s.id} type="button" className={`api-src-tag api-src-btn ${s.id}${on ? ' on' : ''}${off ? ' off' : ''}`} title={on ? `当前统计视角：仅 ${s.label}（再次点击恢复「本渠道」）` : `点击切换统计视角为「仅 ${s.label}」`} onClick={() => toggleClientScope(s.id)}>{s.shortLabel}</button>
              ) : (
                <span key={s.id} className={`api-src-tag ${s.id}`} title={`${s.label} · 渠道 ${s.providerName || s.providerId}`}>{s.shortLabel}</span>
              );
            })}
            <div
              className="q-sub tabular"
              style={{ marginTop: 0, cursor: api.siteType === 'sub2api' && api.pricingCount === 0 ? 'pointer' : undefined }}
              title={api.pricingNote || undefined}
              onClick={api.siteType === 'sub2api' && api.pricingCount === 0 ? () => { setDrawerTab('config'); setShowDrawer(true); } : undefined}
            >
              {api.remoteBalanceEnabled ? '远程余额同步已开启' : '纯本地日志推算 · 零 Key 请求'}
              {api.pricingCount > 0
                ? ` · ${api.pricingCount} 项公开定价`
                : api.siteType === 'sub2api'
                  ? ` · ${config.codexApiProfiles?.[api.activeProviderKey]?.cnyRate ? 'Sub2API 参考单价' : 'Sub2API 需手填汇率/倍率'}`
                  : ' · 内置参考单价'}
            </div>
          </div>
          <div className="api-scope-wrap" ref={scopeRef}>
            <button
              type="button"
              className={`mini-pill ${showScopeMenu ? 'on' : ''}`}
              title="切换统计视角（本渠道 / 仅 DSH / 仅 Codex / 全会话）"
              onClick={() => { setShowProvMenu(false); setShowScopeMenu(v => !v); }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
            >
              <span>{curScopeOpt.label}</span>
              <ChevronDown size={10} />
            </button>
            {showScopeMenu && (
              <div className="api-scope-menu">
                {SCOPE_OPTIONS.map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`api-scope-item ${api.scope === opt.value ? 'on' : ''}`}
                    onClick={() => {
                      setShowScopeMenu(false);
                      void onUpdateConfig({ codexApiScope: opt.value });
                    }}
                  >
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                      <span>{opt.label}</span>
                      <span style={{ fontSize: 9.5, color: 'var(--text-3)', fontWeight: 400 }}>{opt.desc}</span>
                    </span>
                    {api.scope === opt.value && <Check size={12} />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className={`api-hero ${balTone}`}>
        <div className="api-hero-top">
          <span className="api-hero-lbl">
            {balSite !== null ? <Coins size={12} color="var(--emerald)" /> : <ShieldCheck size={12} color="var(--emerald)" />}
            {balSite !== null
              ? (unit === 'site' ? '站内实时预估余额' : '折合人民币预估余额')
              : (api.remoteBalanceEnabled && !api.balanceError ? '正在同步远程余额…' : (unit === 'site' ? '今日站内额度消耗' : '今日 API 本地推算花费'))}
          </span>
          <div className="api-unit-seg" title="切换显示人民币或中转站站内余额/额度">
            <button type="button" className={`api-unit-btn ${unit === 'cny' ? 'on' : ''}`} onClick={() => void onUpdateConfig({ codexApiDisplayUnit: 'cny' })}>¥ 人民币</button>
            <button type="button" className={`api-unit-btn ${unit === 'site' ? 'on' : ''}`} onClick={() => void onUpdateConfig({ codexApiDisplayUnit: 'site' })}>站内余额</button>
          </div>
        </div>
        <div className="api-hero-val tabular">
          <span>{balSite !== null ? fmtVal(balCny, balSite, 2) : fmtVal(api.todayCostCny, api.todayCostUsd, 2)}</span>
        </div>
        <div className="api-hero-foot tabular">
          <span>
            {balSite !== null
              ? `官方已用 ${fmtVal(api.officialUsedCny, api.officialUsedUsd, 2)}${api.officialTotalUsd !== null ? ` / 总额 ${fmtVal(api.officialTotalCny, api.officialTotalUsd, 2)}` : ''} · 校准 ${fmtRelTime(api.balanceSyncedAt)}`
              : `本月 ${fmtVal(api.monthCostCny, api.monthCostUsd, 2)} · 今日 ${api.todayRequests} 次调用`}
          </span>
          <span>缓存命中 {Math.round(api.cacheHitRate * 100)}%</span>
        </div>
      </div>

      {api.remoteBalanceEnabled && api.balanceError && balSite === null && (
        <div className="alert-pill" style={{ fontSize: 10.5, padding: '6px 9px' }}>
          <AlertTriangle size={12} style={{ flexShrink: 0 }} />
          <span>余额接口返回：{api.balanceError}（仍正常按本地日志统计费用）</span>
        </div>
      )}

      <div className="api-kpi-row tabular">
        <div className="api-kpi">
          <div className="kpi-k">{balSite !== null ? '今日花费' : '本月累计'}</div>
          <div className="api-kpi-v" style={{ color: 'var(--cyan)' }}>{balSite !== null ? fmtVal(api.todayCostCny, api.todayCostUsd, 2) : fmtVal(api.monthCostCny, api.monthCostUsd, 2)}</div>
          <div className="kpi-s">{balSite !== null ? `${api.todayRequests} 次请求` : `累计 ${api.totalRequests} 次`}</div>
        </div>
        <div className="api-kpi">
          <div className="kpi-k">今日 Token</div>
          <div className="api-kpi-v">{fmtTokens(api.todayTokens)}</div>
          <div className="kpi-s">思考占比 {Math.round(api.reasoningShare * 100)}%</div>
        </div>
        <div className="api-kpi" onClick={() => setShowDrawer(v => !v)} style={{ cursor: 'pointer' }} title="点击配置该 API 的独立倍率与换算比例">
          <div className="kpi-k">计费倍率</div>
          <div className="api-kpi-v" style={{ color: 'var(--emerald)' }}>
            {api.activeProviderKey === '__all__' ? '分渠道' : api.autoGroupMode ? '按模型' : `${api.effectiveGroupRatio}x`}
          </div>
          <div className="kpi-s" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{api.effectiveGroup}</div>
        </div>
      </div>

      {(api.sources?.length || 0) > 1 && (
        <div className="api-src-row tabular">
          {api.sources!.map(s => {
            const on = isClientExclusive(s.id);
            const off = isClientMuted(s.id);
            return (
              <button
                key={s.id}
                type="button"
                className={`api-src-chip ${s.id}${on ? ' on' : ''}${off ? ' off' : ''}`}
                title={on ? `当前统计视角：仅 ${s.label}（再次点击恢复「本渠道」）` : `点击切换统计视角为「仅 ${s.label}」`}
                onClick={() => toggleClientScope(s.id)}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                  <span className={`api-src-tag ${s.id}`}>{s.shortLabel}</span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-1)' }}>今 {fmtVal(s.todayCostCny, s.todayCostUsd, 2)}</span>
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-3)' }}>
                  累 {fmtVal(s.totalCostCny, s.totalCostUsd, 2)} · {s.totalRequests}次
                </div>
              </button>
            );
          })}
        </div>
      )}

      {showFp && onProbeFingerprint && (
        <ApiFingerprintPanel api={api} onProbe={onProbeFingerprint} />
      )}
      {showDrawer && (
        <CodexApiDrawer api={api} config={config} initialTab={drawerTab} onUpdateConfig={onUpdateConfig} onBindKey={onBindKey} onUnbindKey={onUnbindKey} />
      )}

      <div className="q-chart-wrap">
        <div className="q-chart-head tabular">
          <span>近 7 天 API 推算花费</span>
          <span>
            {focusDay ? `${focusDay.date.slice(5)} · ${fmtVal(focusDay.costCny, focusDay.costUsd, 2)} (${focusDay.requests}次)` : '--'}
          </span>
        </div>
        <div className="q-bars">
          {api.daily7d.map((d, idx) => {
            const v = dayVal(d);
            const h = v > 0 ? Math.max(14, Math.round((v / maxDayCost) * 100)) : 6;
            const on = (hoverDay ?? api.daily7d.length - 1) === idx;
            return (
              <div key={d.date} className="q-bar-col" onMouseEnter={() => setHoverDay(idx)} onMouseLeave={() => setHoverDay(null)}>
                <div className={`q-bar ${v > 0 ? 'has' : ''} ${on ? 'on' : ''}`} style={{ height: `${h}%` }} />
                <span>{d.date.slice(8)}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="api-models">
        <div className="q-chart-head tabular" style={{ marginBottom: 4 }}>
          <span>分模型消耗（{curScopeOpt.label}）</span>
          <span>累计 {fmtTokens(api.totalTokens)} · {fmtVal(api.totalCostCny, api.totalCostUsd, 2)}</span>
        </div>
        {(() => {
          const rows = api.modelBreakdown;
          if (rows.length === 0) {
            return (
              <div style={{ fontSize: 10.5, color: 'var(--text-3)', padding: '6px 0', textAlign: 'center', lineHeight: 1.5 }}>
                当前「{api.providerName} · {curScopeOpt.label}」暂无会话记录，发起对话后自动计费；也可点右上角下拉切换视角。
              </div>
            );
          }
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {rows.slice(0, 7).map(m => {
                const hit = m.inputTokens > 0 ? Math.round((m.cachedInputTokens / m.inputTokens) * 100) : 0;
                const tagCls = (m.sources?.length || 0) > 1 ? 'mixed' : (m.sources?.[0] || '');
                const tagTxt = tagCls === 'mixed' ? '双端' : tagCls === 'dsh' ? 'DSH' : tagCls === 'codex' ? 'Codex' : '';
                return (
                  <div key={`${m.providerKey || ''}:${m.model}`} className="api-model-row tabular">
                    {tagTxt && <span className={`api-src-tag ${tagCls}`}>{tagTxt}</span>}
                    <span className="node-name" title={`${m.model}${m.providerName ? ` (${m.providerName})` : ''} · 输入 ${fmtTokens(m.inputTokens)} / 缓存 ${fmtTokens(m.cachedInputTokens)} / 输出 ${fmtTokens(m.outputTokens)}${m.effectiveRatio ? ` · 倍率 ${m.effectiveRatio}x` : ''}${m.fpNotes?.length ? `\n指纹体检：${m.fpNotes.join('；')}` : ''}`}>
                      {m.model}
                    </span>
                    {m.fpStatus && m.fpStatus !== 'pass' && (
                      <span className={`api-fp-mini ${m.fpStatus}`} title={m.fpNotes?.join('；')} onClick={() => setShowFp(true)}>{m.fpStatus === 'fail' ? '异常' : '存疑'}</span>
                    )}
                    <span style={{ color: 'var(--text-3)', fontSize: 10 }}>
                      {m.requests}次 · {fmtTokens(m.totalTokens)} · 缓{hit}%{m.effectiveRatio ? ` · ${m.effectiveRatio}x` : ''}
                    </span>
                    <span style={{ color: 'var(--cyan)', fontWeight: 700, minWidth: 50, textAlign: 'right' }}>
                      {fmtVal(m.costCny, m.costUsd, 2)}
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })()}
      </div>
    </div>
  );
}
