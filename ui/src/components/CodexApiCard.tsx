import React, { useEffect, useState } from 'react';
import { AlertTriangle, Coins, ExternalLink, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import type { CodexApiSnapshot, MonitorConfig } from '@shared/types';
import { fmtApiMoney, fmtRelTime, resolveApiCnyRate } from '../format';

interface Props {
  api: CodexApiSnapshot;
  config: MonitorConfig;
  onUpdateConfig: (patch: Partial<MonitorConfig>) => Promise<void>;
  onBindKey: (apiKey: string) => Promise<void>;
  onUnbindKey: () => Promise<void>;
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

export function CodexApiCard({ api, config, onUpdateConfig, onBindKey, onUnbindKey, onOpenUrl }: Props) {
  const [showDrawer, setShowDrawer] = useState(false);
  const [showRemoteAdv, setShowRemoteAdv] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyErr, setKeyErr] = useState<string | null>(null);
  const [ratioDraft, setRatioDraft] = useState(config.codexApiGroupRatio != null ? String(config.codexApiGroupRatio) : '');
  const [rateDraft, setRateDraft] = useState(config.codexApiCnyRate > 0 ? String(config.codexApiCnyRate) : '');
  const [budgetDraft, setBudgetDraft] = useState(String(config.codexApiDailyBudgetCny || 0));
  const [lowDraft, setLowDraft] = useState(String(config.codexApiLowBalanceUsd ?? 2));
  const [hoverDay, setHoverDay] = useState<number | null>(null);
  const [srcFilter, setSrcFilter] = useState<'all' | 'codex' | 'dsh'>('all');

  useEffect(() => { setRatioDraft(config.codexApiGroupRatio != null ? String(config.codexApiGroupRatio) : ''); }, [config.codexApiGroupRatio]);
  useEffect(() => { setRateDraft(config.codexApiCnyRate > 0 ? String(config.codexApiCnyRate) : ''); }, [config.codexApiCnyRate]);
  useEffect(() => { setBudgetDraft(String(config.codexApiDailyBudgetCny || 0)); }, [config.codexApiDailyBudgetCny]);

  if (!api.configured && api.totalRequests === 0) {
    return (
      <div className="card q-card codex-api-card" style={{ alignItems: 'center', textAlign: 'center', padding: '18px 14px', gap: 10 }}>
        <ShieldCheck size={24} color="var(--emerald)" />
        <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-1)' }}>暂未检测到按量付费 API 配置</div>
        <div style={{ fontSize: 11, color: 'var(--text-3)', lineHeight: 1.55 }}>
          在 <code style={{ fontFamily: 'monospace' }}>~/.codex/config.toml</code> 或 DeepSeek Harness（<code style={{ fontFamily: 'monospace' }}>~/.dsh</code>）配置第三方按量 API 后会自动识别并纯本地推算花费（零 Key 请求）。如无需此功能可直接关闭。
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button type="button" className="mini-pill" onClick={() => void onUpdateConfig({ codexApiScope: 'all_sessions' })}>预览全部本地会话</button>
          <button type="button" className="mini-pill on" onClick={() => void onUpdateConfig({ codexApiVisible: false })}>关闭 API 计费监测</button>
        </div>
      </div>
    );
  }

  const curMode = config.codexApiCurrency || 'cny';
  const effRate = resolveApiCnyRate(config, api);
  const lowThresh = Math.max(0, Number(config.codexApiLowBalanceUsd) || 2);
  const dailyBudget = Math.max(0, Number(config.codexApiDailyBudgetCny) || 0);
  const bal = api.remoteBalanceEnabled ? api.estimatedBalanceUsd : null;
  const todayCny = api.todayCostUsd * effRate;
  const balTone = bal !== null
    ? (bal <= lowThresh * 0.35 ? 'danger' : bal <= lowThresh ? 'warn' : '')
    : (dailyBudget > 0 && todayCny >= dailyBudget ? (todayCny >= dailyBudget * 1.5 ? 'danger' : 'warn') : '');
  const fmtMain = (usd: number | null | undefined, digits = 3) => fmtApiMoney(usd, config, api, digits);
  const fmtAlt = (usd: number | null | undefined, digits = 2) => (curMode === 'both' && usd != null && Number.isFinite(usd) ? ` ≈ $${usd.toFixed(digits)}` : '');
  const maxDayCost = Math.max(0.01, ...api.daily7d.map(d => d.costUsd));
  const focusDay = hoverDay !== null ? api.daily7d[hoverDay] : api.daily7d[api.daily7d.length - 1];

  const saveKey = async () => {
    setKeyErr(null);
    if (!keyDraft.trim()) { setKeyErr('请输入 API Key'); return; }
    setKeyBusy(true);
    try {
      await onBindKey(keyDraft.trim());
      setKeyDraft('');
    } catch (e: any) {
      setKeyErr(e?.message || '保存失败');
    } finally { setKeyBusy(false); }
  };

  return (
    <div className={`card q-card codex-api-card ${balTone}`}>
      <div className="q-card-top">
        <div className="q-id">
          <span className={`q-dot ${api.hasApiKey || api.totalRequests > 0 ? 'live' : ''}`} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
              <span className="q-prov api">API 按量</span>
              <span className="q-name" title={api.baseUrl}>{api.providerName}</span>
              {(api.sources || []).map(s => (
                <span key={s.id} className={`api-src-tag ${s.id}`} title={`${s.label} · 渠道 ${s.providerName || s.providerId}`}>{s.shortLabel}</span>
              ))}
              {api.activeModel && <span className="q-tier pro">{api.activeModel}</span>}
            </div>
            <div className="q-sub tabular">
              {api.remoteBalanceEnabled
                ? (api.keySource === 'vault' ? '远程同步(加密Key)' : api.keySource === 'env' ? `远程同步(${api.envKeyName})` : '远程同步已开启')
                : '纯本地日志推算 · 零 Key 请求'}
              {api.pricingCount > 0 ? ` · ${api.pricingCount} 项公开定价` : ' · 内置参考单价'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            className="mini-pill"
            title={api.scope === 'provider_only' ? '当前仅统计该付费 API 渠道会话（点击切换为全部本地 Codex 会话）' : '当前统计全部本地 Codex 会话（点击切回仅统计当前 API 渠道）'}
            onClick={() => void onUpdateConfig({ codexApiScope: api.scope === 'provider_only' ? 'all_sessions' : 'provider_only' })}
          >
            {api.scope === 'provider_only' ? '本渠道' : '全会话'}
          </button>
          <button className={`q-icon ${showDrawer ? 'on' : ''}`} title="配置货币、汇率、分组倍率与预算提醒" onClick={() => setShowDrawer(v => !v)}>
            <SlidersHorizontal size={12} />
          </button>
          {api.siteUrl && (
            <button className="q-icon" title={`打开 ${api.providerName} 控制台/充值`} onClick={() => onOpenUrl(api.siteUrl)}>
              <ExternalLink size={12} />
            </button>
          )}
        </div>
      </div>

      <div className={`api-hero ${balTone}`}>
        <div className="api-hero-top">
          <span className="api-hero-lbl">
            {bal !== null ? <Coins size={12} color="var(--emerald)" /> : <ShieldCheck size={12} color="var(--emerald)" />}
            {bal !== null ? 'API 实时预估余额' : '今日 API 本地推算花费'}
          </span>
          {bal !== null ? (
            <span className="q-sub tabular">校准 {fmtRelTime(api.balanceSyncedAt)}</span>
          ) : (
            <button className="mini-pill" onClick={() => setShowDrawer(v => !v)} title="点击切换币种、汇率或分组倍率">
              1$ = ¥{effRate} · {api.autoGroupMode ? '按模型分组' : `${api.effectiveGroupRatio}x`}
            </button>
          )}
        </div>
        <div className="api-hero-val tabular">
          {bal !== null ? (
            <>
              <span>{fmtMain(bal, 2)}</span>
              {curMode === 'both' && <span className="api-cny-pill">≈ ${bal.toFixed(2)}</span>}
            </>
          ) : (
            <>
              <span>{fmtMain(api.todayCostUsd, 3)}</span>
              {curMode === 'both' && <span className="api-cny-pill">≈ ${api.todayCostUsd.toFixed(3)}</span>}
            </>
          )}
        </div>
        <div className="api-hero-foot tabular">
          <span>
            {bal !== null
              ? `官方已用 ${fmtMain(api.officialUsedUsd, 2)}${api.officialTotalUsd !== null ? ` / 总额 ${fmtMain(api.officialTotalUsd, 2)}` : ''}`
              : `本月 ${fmtMain(api.monthCostUsd, 2)}${fmtAlt(api.monthCostUsd, 2)} · 今日 ${api.todayRequests} 次调用`}
          </span>
          <span>缓存命中 {Math.round(api.cacheHitRate * 100)}%</span>
        </div>
      </div>

      {api.remoteBalanceEnabled && api.balanceError && bal === null && (
        <div className="alert-pill" style={{ fontSize: 10.5, padding: '6px 9px' }}>
          <AlertTriangle size={12} style={{ flexShrink: 0 }} />
          <span>余额接口返回：{api.balanceError}（仍正常按本地日志统计费用）</span>
        </div>
      )}

      <div className="api-kpi-row tabular">
        <div className="api-kpi">
          <div className="kpi-k">{bal !== null ? '今日花费' : '本月累计'}</div>
          <div className="api-kpi-v" style={{ color: 'var(--cyan)' }}>{fmtMain(bal !== null ? api.todayCostUsd : api.monthCostUsd, 2)}</div>
          <div className="kpi-s">{bal !== null ? `${api.todayRequests} 次请求` : `累计 ${api.totalRequests} 次`}</div>
        </div>
        <div className="api-kpi">
          <div className="kpi-k">今日 Token</div>
          <div className="api-kpi-v">{fmtTokens(api.todayTokens)}</div>
          <div className="kpi-s">思考占比 {Math.round(api.reasoningShare * 100)}%</div>
        </div>
        <div className="api-kpi" onClick={() => setShowDrawer(v => !v)} style={{ cursor: 'pointer' }} title="点击调整分组倍率或汇率">
          <div className="kpi-k">计费倍率</div>
          <div className="api-kpi-v" style={{ color: 'var(--emerald)' }}>{api.autoGroupMode ? '按模型' : `${api.effectiveGroupRatio}x`}</div>
          <div className="kpi-s" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{api.effectiveGroup}</div>
        </div>
      </div>

      {(api.sources?.length || 0) > 1 && (
        <div className="api-src-row tabular">
          {api.sources!.map(s => {
            const active = srcFilter === s.id;
            return (
              <button
                key={s.id}
                type="button"
                className={`api-src-chip ${active ? 'on' : ''}`}
                title={`点击${active ? '取消筛选' : `仅查看 ${s.label} 模型明细`}（渠道：${s.providerName || s.providerId}）`}
                onClick={() => setSrcFilter(active ? 'all' : s.id)}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                  <span className={`api-src-tag ${s.id}`}>{s.shortLabel}</span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-1)' }}>今 {fmtMain(s.todayCostUsd, 2)}</span>
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-3)' }}>
                  累 {fmtMain(s.totalCostUsd, 2)} · {s.totalRequests}次
                </div>
              </button>
            );
          })}
        </div>
      )}

      {showDrawer && (
        <div className="api-drawer">
          <div className="form-row">
            <span>显示货币</span>
            <div style={{ display: 'flex', gap: 4 }}>
              {([['cny', '¥ 人民币'], ['usd', '$ 美元'], ['both', '双币种']] as const).map(([m, label]) => (
                <button key={m} type="button" className={`mini-pill ${curMode === m ? 'on' : ''}`} onClick={() => void onUpdateConfig({ codexApiCurrency: m })}>{label}</button>
              ))}
            </div>
          </div>
          <div className="form-row">
            <span>汇率 (1$ 额度 = ¥)</span>
            <input
              className="inp tabular" style={{ width: 96 }} placeholder={`自动 (${api.siteCnyRate > 0 ? api.siteCnyRate : 7.2})`}
              value={rateDraft} onChange={e => setRateDraft(e.target.value)}
              onBlur={() => {
                const n = parseFloat(rateDraft);
                const v = Number.isFinite(n) && n > 0 ? n : 0;
                setRateDraft(v > 0 ? String(v) : '');
                void onUpdateConfig({ codexApiCnyRate: v });
              }}
            />
          </div>
          {api.availableGroups.length > 0 && (
            <div className="form-row">
              <span>中转站分组倍率</span>
              <select
                className="inp" style={{ width: 165, fontSize: 11 }}
                value={config.codexApiGroup || ''}
                onChange={e => {
                  setRatioDraft('');
                  void onUpdateConfig({ codexApiGroup: e.target.value, codexApiGroupRatio: null });
                }}
              >
                <option value="">默认 ({api.availableGroups.find(g => g.name === 'default')?.ratio ?? 1}x)</option>
                <option value="auto">按模型自动匹配分组 (推荐)</option>
                {api.availableGroups.map(g => (
                  <option key={g.name} value={g.name}>{g.name} ({g.ratio}x)</option>
                ))}
              </select>
            </div>
          )}
          {(api.dshProviders?.length || 0) > 0 && (
            <div className="form-row">
              <span>DeepSeek Harness 渠道</span>
              <select
                className="inp" style={{ width: 165, fontSize: 11 }}
                value={config.codexApiDshProvider || ''}
                onChange={e => void onUpdateConfig({ codexApiDshProvider: e.target.value })}
              >
                <option value="">自动匹配同源渠道</option>
                <option value="__none__">不统计 DSH</option>
                {api.dshProviders!.map(p => (
                  <option key={p.id} value={p.id}>{p.displayName} ({p.id})</option>
                ))}
              </select>
            </div>
          )}
          <div className="form-row">
            <span>自定义倍率 (留空跟分组)</span>
            <input
              className="inp tabular" style={{ width: 96 }} placeholder={String(api.effectiveGroupRatio)}
              value={ratioDraft} onChange={e => setRatioDraft(e.target.value)}
              onBlur={() => {
                const n = parseFloat(ratioDraft);
                void onUpdateConfig({ codexApiGroupRatio: Number.isFinite(n) && n > 0 ? n : null });
              }}
            />
          </div>
          <div className="form-row">
            <span>今日花费预警 (¥, 0关闭)</span>
            <input
              className="inp tabular" style={{ width: 96 }} value={budgetDraft}
              onChange={e => setBudgetDraft(e.target.value)}
              onBlur={() => {
                const v = Math.max(0, parseFloat(budgetDraft) || 0);
                setBudgetDraft(String(v));
                void onUpdateConfig({ codexApiDailyBudgetCny: v });
              }}
            />
          </div>
          <div className="form-row" style={{ borderTop: '1px solid var(--glass-border-soft)', marginTop: 3, paddingTop: 6 }}>
            <span style={{ cursor: 'pointer', color: 'var(--text-3)', fontSize: 11 }} onClick={() => setShowRemoteAdv(v => !v)}>
              {showRemoteAdv ? '▾ 隐藏：远程查官方余额（仅限自有 Key）' : '▸ 高级：远程查官方余额（默认关闭，不发 Key）'}
            </span>
          </div>
          {showRemoteAdv && (
            <>
              <div className="form-row">
                <span>启用 Key 查远程官方余额</span>
                <button
                  type="button" role="switch" aria-checked={Boolean(config.codexApiRemoteBalanceEnabled)}
                  className={`ios-switch sm ${config.codexApiRemoteBalanceEnabled ? 'on' : ''}`}
                  onClick={() => void onUpdateConfig({ codexApiRemoteBalanceEnabled: !config.codexApiRemoteBalanceEnabled })}
                ><span className="ios-switch-thumb" /></button>
              </div>
              {config.codexApiRemoteBalanceEnabled && (
                <>
                  <div className="form-row">
                    <span>自定义 API Key（加密存本地）</span>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                      <input type="password" className="inp" style={{ width: 112, fontSize: 11 }} placeholder={api.hasApiKey ? '已就绪' : 'sk-...'} value={keyDraft} onChange={e => setKeyDraft(e.target.value)} />
                      <button className="mini-pill on" disabled={keyBusy} onClick={() => void saveKey()}>{keyBusy ? '验证…' : '保存'}</button>
                      {api.keySource === 'vault' && <button className="mini-pill" onClick={() => void onUnbindKey()}>清除</button>}
                    </div>
                  </div>
                  {keyErr && <div className="q-err">{keyErr}</div>}
                  <div className="form-row">
                    <span>远程低余额预警 ($)</span>
                    <input className="inp tabular" style={{ width: 82 }} value={lowDraft} onChange={e => setLowDraft(e.target.value)} onBlur={() => { const v = Math.max(0, parseFloat(lowDraft) || 0); setLowDraft(String(v)); void onUpdateConfig({ codexApiLowBalanceUsd: v }); }} />
                  </div>
                </>
              )}
            </>
          )}
          <div className="form-row" style={{ borderTop: '1px solid var(--glass-border-soft)', marginTop: 4, paddingTop: 6 }}>
            <span style={{ color: 'var(--text-3)' }}>不需要按量 API 计费？</span>
            <button type="button" className="mini-pill" onClick={() => void onUpdateConfig({ codexApiVisible: false })}>关闭并隐藏</button>
          </div>
        </div>
      )}

      <div className="q-chart-wrap">
        <div className="q-chart-head tabular">
          <span>近 7 天 API 推算花费</span>
          <span>
            {focusDay
              ? `${focusDay.date.slice(5)} · ${fmtMain(focusDay.costUsd, 3)}${fmtAlt(focusDay.costUsd, 2)} (${focusDay.requests}次)`
              : '--'}
          </span>
        </div>
        <div className="q-bars">
          {api.daily7d.map((d, idx) => {
            const h = d.costUsd > 0 ? Math.max(14, Math.round((d.costUsd / maxDayCost) * 100)) : 6;
            const on = (hoverDay ?? api.daily7d.length - 1) === idx;
            return (
              <div key={d.date} className="q-bar-col" onMouseEnter={() => setHoverDay(idx)} onMouseLeave={() => setHoverDay(null)}>
                <div className={`q-bar ${d.costUsd > 0 ? 'has' : ''} ${on ? 'on' : ''}`} style={{ height: `${h}%` }} />
                <span>{d.date.slice(8)}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="api-models">
        <div className="q-chart-head tabular" style={{ marginBottom: 4 }}>
          <span>分模型消耗（{srcFilter === 'all' ? (api.scope === 'provider_only' ? '当前 API 渠道' : '全部本地会话') : (srcFilter === 'dsh' ? '仅 DSH' : '仅 Codex')}）</span>
          <span>累计 {fmtTokens(api.totalTokens)} · {fmtMain(api.totalCostUsd, 3)}</span>
        </div>
        {(() => {
          const rows = srcFilter === 'all'
            ? api.modelBreakdown
            : api.modelBreakdown.filter(m => m.sources?.includes(srcFilter));
          if (rows.length === 0) {
            return (
              <div style={{ fontSize: 10.5, color: 'var(--text-3)', padding: '6px 0', textAlign: 'center', lineHeight: 1.5 }}>
                {api.scope === 'provider_only'
                  ? `当前 ${api.providerName} 渠道尚无对应会话日志，发起对话后即自动计费；或点右上角「本渠道」切换预览全部本地会话。`
                  : '暂无本地会话 Token 记录。'}
              </div>
            );
          }
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {rows.slice(0, 6).map(m => {
                const hit = m.inputTokens > 0 ? Math.round((m.cachedInputTokens / m.inputTokens) * 100) : 0;
                const tagCls = (m.sources?.length || 0) > 1 ? 'mixed' : (m.sources?.[0] || '');
                const tagTxt = tagCls === 'mixed' ? '双端' : tagCls === 'dsh' ? 'DSH' : tagCls === 'codex' ? 'Codex' : '';
                return (
                  <div key={m.model} className="api-model-row tabular">
                    {tagTxt && <span className={`api-src-tag ${tagCls}`}>{tagTxt}</span>}
                    <span className="node-name" title={`${m.model} · 输入 ${fmtTokens(m.inputTokens)} / 缓存 ${fmtTokens(m.cachedInputTokens)} / 输出 ${fmtTokens(m.outputTokens)}${m.effectiveRatio ? ` · 倍率 ${m.effectiveRatio}x` : ''}`}>
                      {m.model}
                    </span>
                    <span style={{ color: 'var(--text-3)', fontSize: 10 }}>
                      {m.requests}次 · {fmtTokens(m.totalTokens)} · 缓{hit}%{api.autoGroupMode && m.effectiveRatio ? ` · ${m.effectiveRatio}x` : ''}
                    </span>
                    <span style={{ color: 'var(--cyan)', fontWeight: 700, minWidth: 50, textAlign: 'right' }}>
                      {fmtMain(m.costUsd, 3)}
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
