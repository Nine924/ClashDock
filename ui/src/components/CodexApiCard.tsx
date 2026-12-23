import React, { useState } from 'react';
import { AlertTriangle, Coins, ExternalLink, KeyRound, SlidersHorizontal } from 'lucide-react';
import type { CodexApiSnapshot, MonitorConfig } from '@shared/types';
import { fmtRelTime } from '../format';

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
  const [keyDraft, setKeyDraft] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyErr, setKeyErr] = useState<string | null>(null);
  const [ratioDraft, setRatioDraft] = useState(config.codexApiGroupRatio != null ? String(config.codexApiGroupRatio) : '');
  const [rateDraft, setRateDraft] = useState(String(config.codexApiCnyRate || 0));
  const [lowDraft, setLowDraft] = useState(String(config.codexApiLowBalanceUsd ?? 2));
  const [hoverDay, setHoverDay] = useState<number | null>(null);

  const cnyRate = Math.max(0, Number(config.codexApiCnyRate) || 0);
  const lowThresh = Math.max(0, Number(config.codexApiLowBalanceUsd) || 2);
  const bal = api.estimatedBalanceUsd;
  const balTone = bal === null ? '' : bal <= lowThresh * 0.35 ? 'danger' : bal <= lowThresh ? 'warn' : '';
  const cnyText = (usd: number) => (cnyRate > 0 ? ` ≈ ¥${(usd * cnyRate).toFixed(2)}` : '');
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
              {api.activeModel && <span className="q-tier pro">{api.activeModel}</span>}
            </div>
            <div className="q-sub tabular">
              {api.keySource === 'vault' ? '本机加密 Key' : api.keySource === 'env' ? `环境变量 ${api.envKeyName}` : api.keySource === 'auth' ? 'Codex Auth Key' : '仅本地日志统计'}
              {api.pricingCount > 0 ? ` · 已同步 ${api.pricingCount} 项定价` : ' · 内置参考单价'}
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
          <button className={`q-icon ${showDrawer ? 'on' : ''}`} title="配置 API Key、分组倍率与人民币汇率" onClick={() => setShowDrawer(v => !v)}>
            {api.hasApiKey ? <SlidersHorizontal size={12} /> : <KeyRound size={12} />}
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
            <Coins size={12} color="var(--emerald)" />
            {bal !== null ? 'API 实时预估余额' : '今日 API 估算花费'}
          </span>
          {bal !== null ? (
            <span className="q-sub tabular">校准 {fmtRelTime(api.balanceSyncedAt)}</span>
          ) : !api.hasApiKey ? (
            <button className="mini-pill on" onClick={() => setShowDrawer(true)}>
              <KeyRound size={10} /> 绑定 Key 查余额
            </button>
          ) : (
            <span className="q-sub tabular">累计 {fmtUsd(api.totalCostUsd, 3)}</span>
          )}
        </div>
        <div className="api-hero-val tabular">
          {bal !== null ? (
            <>
              <span>${bal.toFixed(2)}<small>{bal.toFixed(4).slice(bal.toFixed(2).length)}</small></span>
              {cnyRate > 0 && <span className="api-cny-pill">≈ ¥{(bal * cnyRate).toFixed(2)}</span>}
            </>
          ) : (
            <>
              <span>${api.todayCostUsd.toFixed(3)}</span>
              {cnyRate > 0 && <span className="api-cny-pill">≈ ¥{(api.todayCostUsd * cnyRate).toFixed(2)}</span>}
            </>
          )}
        </div>
        <div className="api-hero-foot tabular">
          <span>
            {bal !== null
              ? `官方已用 ${fmtUsd(api.officialUsedUsd, 2)}${api.officialTotalUsd !== null ? ` / 总额 ${fmtUsd(api.officialTotalUsd, 2)}` : ''}`
              : `本月 ${fmtUsd(api.monthCostUsd, 3)}${cnyText(api.monthCostUsd)} · 累计 ${api.totalRequests} 次调用`}
          </span>
          <span>缓存命中 {Math.round(api.cacheHitRate * 100)}%</span>
        </div>
      </div>

      {api.balanceError && api.hasApiKey && bal === null && (
        <div className="alert-pill" style={{ fontSize: 10.5, padding: '6px 9px' }}>
          <AlertTriangle size={12} style={{ flexShrink: 0 }} />
          <span>余额接口返回：{api.balanceError}（仍正常按本地日志统计费用）</span>
        </div>
      )}

      <div className="api-kpi-row tabular">
        <div className="api-kpi">
          <div className="kpi-k">今日花费</div>
          <div className="api-kpi-v" style={{ color: 'var(--cyan)' }}>{fmtUsd(api.todayCostUsd, 3)}</div>
          <div className="kpi-s">{cnyRate > 0 ? `≈ ¥${(api.todayCostUsd * cnyRate).toFixed(2)}` : `${api.todayRequests} 次请求`}</div>
        </div>
        <div className="api-kpi">
          <div className="kpi-k">今日 Token</div>
          <div className="api-kpi-v">{fmtTokens(api.todayTokens)}</div>
          <div className="kpi-s">思考占比 {Math.round(api.reasoningShare * 100)}%</div>
        </div>
        <div className="api-kpi" onClick={() => setShowDrawer(v => !v)} style={{ cursor: 'pointer' }} title="点击调整分组倍率或汇率">
          <div className="kpi-k">计费倍率</div>
          <div className="api-kpi-v" style={{ color: 'var(--emerald)' }}>{api.effectiveGroupRatio}x</div>
          <div className="kpi-s" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{api.effectiveGroup}</div>
        </div>
      </div>

      {showDrawer && (
        <div className="api-drawer">
          <div className="form-row">
            <span>API Key（本机加密）</span>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input
                type="password" className="inp" style={{ width: 128, fontSize: 11 }}
                placeholder={api.hasApiKey ? '已配置，留空不变' : 'sk-...'}
                value={keyDraft} onChange={e => setKeyDraft(e.target.value)}
              />
              <button className="mini-pill on" disabled={keyBusy} onClick={() => void saveKey()}>
                {keyBusy ? '验证…' : '保存'}
              </button>
              {api.keySource === 'vault' && (
                <button className="mini-pill" onClick={() => void onUnbindKey()}>清除</button>
              )}
            </div>
          </div>
          {keyErr && <div className="q-err">{keyErr}</div>}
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
                {api.availableGroups.map(g => (
                  <option key={g.name} value={g.name}>{g.name} ({g.ratio}x)</option>
                ))}
              </select>
            </div>
          )}
          <div className="form-row">
            <span>自定义倍率 (留空跟分组)</span>
            <input
              className="inp tabular" style={{ width: 82 }} placeholder={String(api.effectiveGroupRatio)}
              value={ratioDraft} onChange={e => setRatioDraft(e.target.value)}
              onBlur={() => {
                const n = parseFloat(ratioDraft);
                void onUpdateConfig({ codexApiGroupRatio: Number.isFinite(n) && n > 0 ? n : null });
              }}
            />
          </div>
          <div className="form-row">
            <span>人民币折算 (1$ = ¥, 0仅美元)</span>
            <input
              className="inp tabular" style={{ width: 82 }} value={rateDraft}
              onChange={e => setRateDraft(e.target.value)}
              onBlur={() => {
                const v = Math.max(0, parseFloat(rateDraft) || 0);
                setRateDraft(String(v));
                void onUpdateConfig({ codexApiCnyRate: v });
              }}
            />
          </div>
          <div className="form-row">
            <span>低余额预警阈值 ($)</span>
            <input
              className="inp tabular" style={{ width: 82 }} value={lowDraft}
              onChange={e => setLowDraft(e.target.value)}
              onBlur={() => {
                const v = Math.max(0, parseFloat(lowDraft) || 0);
                setLowDraft(String(v));
                void onUpdateConfig({ codexApiLowBalanceUsd: v });
              }}
            />
          </div>
        </div>
      )}

      <div className="q-chart-wrap">
        <div className="q-chart-head tabular">
          <span>近 7 天 API 花费</span>
          <span>
            {focusDay
              ? `${focusDay.date.slice(5)} · ${fmtUsd(focusDay.costUsd, 3)}${cnyText(focusDay.costUsd)} (${focusDay.requests}次)`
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
          <span>分模型消耗（{api.scope === 'provider_only' ? '当前 API 渠道' : '全部本地会话'}）</span>
          <span>累计 {fmtTokens(api.totalTokens)} · {fmtUsd(api.totalCostUsd, 3)}</span>
        </div>
        {api.modelBreakdown.length === 0 ? (
          <div style={{ fontSize: 10.5, color: 'var(--text-3)', padding: '6px 0', textAlign: 'center', lineHeight: 1.5 }}>
            {api.scope === 'provider_only'
              ? `当前 ${api.providerName} 渠道尚无会话日志，用 Codex 发起对话后即自动计费；或点右上角「本渠道」切换预览全部本地会话。`
              : '暂无本地 Codex 会话 Token 记录。'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {api.modelBreakdown.slice(0, 5).map(m => {
              const hit = m.inputTokens > 0 ? Math.round((m.cachedInputTokens / m.inputTokens) * 100) : 0;
              return (
                <div key={m.model} className="api-model-row tabular">
                  <span className="node-name" title={`${m.model} · 输入 ${fmtTokens(m.inputTokens)} / 缓存 ${fmtTokens(m.cachedInputTokens)} / 输出 ${fmtTokens(m.outputTokens)}`}>
                    {m.model}
                  </span>
                  <span style={{ color: 'var(--text-3)', fontSize: 10 }}>{m.requests}次 · {fmtTokens(m.totalTokens)} · 缓{hit}%</span>
                  <span style={{ color: 'var(--cyan)', fontWeight: 700, minWidth: 50, textAlign: 'right' }}>
                    {fmtUsd(m.costUsd, 3)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
