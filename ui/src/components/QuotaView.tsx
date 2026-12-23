import React, { useEffect, useState } from 'react';
import { AlertTriangle, Eye, EyeOff, Plus, RefreshCw, Shield, SlidersHorizontal } from 'lucide-react';
import { isQuotaCapsuleProviderVisible, isQuotaPoolVisible, isQuotaProviderVisible } from '@shared/defaults';
import type { AiProvider, MonitorConfig, MonitorSnapshot } from '@shared/types';
import { CodexApiCard } from './CodexApiCard';
import { QuotaAccountCard } from './QuotaAccountCard';

interface QuotaViewProps {
  snap: MonitorSnapshot;
  onUpdateConfig: (patch: Partial<MonitorConfig>) => Promise<void>;
  onRefreshQuota: () => Promise<void>;
  onUpdateAccountMeta: (email: string, patch: { alias?: string; pinned?: boolean }) => Promise<void>;
  onRemoveAccount: (email: string) => Promise<void>;
  onBindManualCred: (email: string, rawJson: string) => Promise<void>;
  onUnbindManualCred: (email: string) => Promise<void>;
  onManualRefreshAccount: (email: string) => Promise<void>;
  onBindCodexApiKey?: (apiKey: string) => Promise<void>;
  onUnbindCodexApiKey?: () => Promise<void>;
  onOpenUrl?: (url: string) => void;
}

export function QuotaView(props: QuotaViewProps) {
  const { snap, onUpdateConfig, onRefreshQuota, onUpdateAccountMeta, onRemoveAccount, onBindManualCred, onUnbindManualCred, onManualRefreshAccount, onBindCodexApiKey, onUnbindCodexApiKey, onOpenUrl } = props;
  const q = snap.aiQuota;
  const cfg = snap.config;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showCfg, setShowCfg] = useState(false);
  const [showAdv, setShowAdv] = useState(false);
  const [bindEmail, setBindEmail] = useState<string | null>(null);
  const [bindJson, setBindJson] = useState('');
  const [bindErr, setBindErr] = useState<string | null>(null);
  const [threshDraft, setThreshDraft] = useState(String(cfg.quotaLowThresholdPct ?? 20));
  const [filterProv, setFilterProv] = useState<'all' | AiProvider>('all');

  const providers = q.providers || [];
  const visibleProviders = providers.filter(p => isQuotaProviderVisible(cfg, p.provider));
  const enabledAccounts = q.accounts.filter(a => isQuotaProviderVisible(cfg, a.provider));
  const hasAgy = (q.detectedApps || []).includes('antigravity');
  const hasCodex = (q.detectedApps || []).includes('codex');
  const multiApp = visibleProviders.length > 1;
  const activeFilter: 'all' | AiProvider = multiApp && (filterProv === 'all' || visibleProviders.some(p => p.provider === filterProv)) ? filterProv : 'all';
  const visibleAccounts = activeFilter === 'all' ? enabledAccounts : enabledAccounts.filter(a => a.provider === activeFilter);
  const singleProv = visibleProviders.length === 1 ? visibleProviders[0] : (providers.length === 1 ? providers[0] : null);
  const anyConnected = visibleProviders.some(p => p.connected) || (visibleProviders.length === 0 && providers.some(p => p.connected));
  const headerTitle = singleProv
    ? (singleProv.connected ? `${singleProv.label} 已连接` : `等待 ${singleProv.label}`)
    : multiApp
      ? visibleProviders.map(p => `${p.shortLabel}${p.connected ? '在线' : '离线'}`).join(' · ')
      : providers.length > 0 ? '已隐藏全部额度显示' : '本机未检测到 AI 软件';

  const toggleProvider = (p: AiProvider) => {
    const next = !isQuotaProviderVisible(cfg, p);
    void onUpdateConfig({ quotaVisibleProviders: { ...(cfg.quotaVisibleProviders || {}), [p]: next } });
  };
  const toggleCapsuleProvider = (p: AiProvider) => {
    const next = cfg.quotaCapsuleProviders?.[p] === false;
    void onUpdateConfig({ quotaCapsuleProviders: { ...(cfg.quotaCapsuleProviders || {}), [p]: next } });
  };
  const togglePool = (poolKey: string) => {
    const next = !isQuotaPoolVisible(cfg, poolKey);
    void onUpdateConfig({ quotaVisiblePools: { ...(cfg.quotaVisiblePools || {}), [poolKey]: next } });
  };

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const submitBind = async () => {
    setBindErr(null);
    try {
      await onBindManualCred((bindEmail || '').trim(), bindJson.trim());
      setBindEmail(null);
      setBindJson('');
    } catch (e: any) {
      setBindErr(e?.message || '凭据 JSON 格式无效');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="ctrl-bar" style={{ justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          <span className={`q-dot ${anyConnected ? 'live' : ''}`} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-1)' }}>
              {headerTitle}
            </div>
            <div style={{ fontSize: 10, color: 'var(--text-3)' }}>
              {providers.length > 0 ? `仅显示本机已安装软件 · 共 ${q.accounts.length} 个账号` : '安装 Antigravity 或 Codex 后自动识别'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            className={`mini-pill ${cfg.quotaPrivacyMask ? 'on' : ''}`}
            title={cfg.quotaPrivacyMask ? '已开启邮箱隐私打码' : '点击隐藏邮箱中间字符'}
            onClick={() => void onUpdateConfig({ quotaPrivacyMask: !cfg.quotaPrivacyMask })}
          >
            {cfg.quotaPrivacyMask ? <EyeOff size={11} /> : <Eye size={11} />}
          </button>
          <button
            className={`mini-pill ${showCfg ? 'on' : ''}`}
            title="控制每个软件/池子的显示开关与提醒阈值"
            onClick={() => setShowCfg(v => !v)}
          >
            <SlidersHorizontal size={11} /> 显示
          </button>
          <button className="mini-pill on" title="立即只读刷新当前活跃账号" onClick={() => void onRefreshQuota()}>
            <RefreshCw size={11} className={q.syncing ? 'spin' : ''} /> 刷新
          </button>
        </div>
      </div>

      {showCfg && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {providers.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 6, marginBottom: 4, borderBottom: '1px solid var(--glass-border-soft)' }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--text-2)', marginBottom: 2 }}>各额度显示开关（仅本机已安装）</div>
              {providers.map(p => {
                const on = isQuotaProviderVisible(cfg, p.provider);
                const capOn = isQuotaCapsuleProviderVisible(cfg, p.provider);
                return (
                  <div key={p.provider} className="form-row">
                    <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <span className={`q-dot sm ${p.connected ? 'live' : ''}`} />
                      <span>{p.label}</span>
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button
                        type="button"
                        className={`mini-pill ${capOn ? 'on' : ''}`}
                        disabled={!on || !(cfg.showCapsuleQuotaBadge ?? true)}
                        style={{ opacity: !on || !(cfg.showCapsuleQuotaBadge ?? true) ? 0.42 : 1 }}
                        title={capOn ? `小胶囊显示 ${p.shortLabel} 圆环（点击隐藏）` : `小胶囊已隐藏 ${p.shortLabel} 圆环（点击显示）`}
                        onClick={() => toggleCapsuleProvider(p.provider)}
                      >
                        胶囊
                      </button>
                      <button type="button" role="switch" aria-checked={on} className={`ios-switch sm ${on ? 'on' : ''}`} onClick={() => toggleProvider(p.provider)}><span className="ios-switch-thumb" /></button>
                    </div>
                  </div>
                );
              })}
              {hasAgy && isQuotaProviderVisible(cfg, 'antigravity') && (
                <div className="form-row">
                  <span style={{ color: 'var(--text-3)' }}>Antigravity 子额度池</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {(['Gemini', 'Claude & GPT'] as const).map(pk => {
                      const on = isQuotaPoolVisible(cfg, pk);
                      return (
                        <button key={pk} type="button" className={`mini-pill ${on ? 'on' : ''}`} onClick={() => togglePool(pk)}>
                          {pk}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
          <div className="form-row">
            <span>小胶囊显示 AI 额度徽章（总控）</span>
            <button type="button" role="switch" aria-checked={cfg.showCapsuleQuotaBadge ?? true} className={`ios-switch sm ${(cfg.showCapsuleQuotaBadge ?? true) ? 'on' : ''}`} onClick={() => void onUpdateConfig({ showCapsuleQuotaBadge: !(cfg.showCapsuleQuotaBadge ?? true) })}><span className="ios-switch-thumb" /></button>
          </div>
          <div className="form-row">
            <span>低额度预警阈值 (%)</span>
            <input
              className="inp tabular" style={{ width: 68 }} value={threshDraft}
              onChange={e => setThreshDraft(e.target.value)}
              onBlur={() => {
                const v = Math.max(1, Math.min(90, parseInt(threshDraft, 10) || 20));
                setThreshDraft(String(v));
                void onUpdateConfig({ quotaLowThresholdPct: v });
              }}
            />
          </div>
          <div className="form-row">
            <span>周期重置回满系统通知</span>
            <button type="button" role="switch" aria-checked={cfg.quotaNotifyReset ?? true} className={`ios-switch sm ${(cfg.quotaNotifyReset ?? true) ? 'on' : ''}`} onClick={() => void onUpdateConfig({ quotaNotifyReset: !(cfg.quotaNotifyReset ?? true) })}><span className="ios-switch-thumb" /></button>
          </div>
          {hasAgy && (
            <>
              <div className="form-row" style={{ borderTop: '1px solid var(--glass-border-soft)', marginTop: 4, paddingTop: 8 }}>
                <span style={{ cursor: 'pointer', color: 'var(--text-3)' }} onClick={() => setShowAdv(v => !v)}>
                  {showAdv ? '▾ 隐藏高级选项（风控慎用）' : '▸ 高级选项：单号手动刷新（默认关闭）'}
                </span>
              </div>
              {showAdv && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="alert-pill danger" style={{ fontSize: 10.5, padding: '6px 9px' }}>
                    <AlertTriangle size={12} style={{ flexShrink: 0 }} />
                    <span>开启后仅对你主动绑定凭据的 Antigravity 备用小号提供“单次手动刷新”按钮，绝不自动轮询、不碰官方文件；直连 Google 接口仍存在风控标记风险，请勿对主力号使用。</span>
                  </div>
                  <div className="form-row">
                    <span>启用单号手动刷新按钮</span>
                    <button type="button" role="switch" aria-checked={Boolean(cfg.quotaManualRefreshEnabled)} className={`ios-switch sm ${cfg.quotaManualRefreshEnabled ? 'on' : ''}`} onClick={() => void onUpdateConfig({ quotaManualRefreshEnabled: !cfg.quotaManualRefreshEnabled })}><span className="ios-switch-thumb" /></button>
                  </div>
                  {cfg.quotaManualRefreshEnabled && (
                    <button className="mini-pill" style={{ justifyContent: 'center' }} onClick={() => { setBindEmail(''); setBindJson(''); setBindErr(null); }}>
                      <Plus size={11} /> 新增独立小号凭据 JSON
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {bindEmail !== null && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="card-h" style={{ marginBottom: 2 }}>
            <span>绑定独立小号凭据（本地加密存储）</span>
            <button className="mini-pill" onClick={() => setBindEmail(null)}>取消</button>
          </div>
          <input className="inp" style={{ width: '100%' }} placeholder="账号邮箱 (如 backup@gmail.com)" value={bindEmail} onChange={e => setBindEmail(e.target.value)} />
          <textarea
            className="inp" rows={3} style={{ width: '100%', resize: 'vertical', fontFamily: 'monospace', fontSize: 10.5 }}
            placeholder='粘贴 OAuth JSON（含 access_token 或 refresh_token + client_id）'
            value={bindJson} onChange={e => setBindJson(e.target.value)}
          />
          {bindErr && <div className="q-err">{bindErr}</div>}
          <button className="btn-primary" style={{ padding: 7 }} onClick={() => void submitBind()}>保存加密凭据</button>
        </div>
      )}

      {multiApp && (
        <div className="q-filter-bar">
          <button className={`mini-pill ${activeFilter === 'all' ? 'on' : ''}`} onClick={() => setFilterProv('all')}>
            全部 ({enabledAccounts.length})
          </button>
          {visibleProviders.map(p => (
            <button key={p.provider} className={`mini-pill ${activeFilter === p.provider ? 'on' : ''}`} onClick={() => setFilterProv(p.provider)}>
              <span className={`q-dot sm ${p.connected ? 'live' : ''}`} />
              {p.label} ({enabledAccounts.filter(a => a.provider === p.provider).length})
            </button>
          ))}
        </div>
      )}

      {!anyConnected && enabledAccounts.length > 0 && (
        <div className="alert-pill" style={{ fontSize: 11 }}>
          <Shield size={12} /><span>当前未检出活跃会话，下方展示历史快照与本地倒计时推算。</span>
        </div>
      )}

      {q.codexApi?.configured && isQuotaProviderVisible(cfg, 'codex') && (activeFilter === 'all' || activeFilter === 'codex') && (
        <CodexApiCard
          api={q.codexApi}
          config={cfg}
          onUpdateConfig={onUpdateConfig}
          onBindKey={async k => { await onBindCodexApiKey?.(k); }}
          onUnbindKey={async () => { await onUnbindCodexApiKey?.(); }}
          onOpenUrl={u => (onOpenUrl ? onOpenUrl(u) : window.open(u, '_blank', 'noopener'))}
        />
      )}

      {providers.length > 0 && visibleProviders.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '18px 14px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700 }}>已隐藏全部软件的额度显示</div>
          <div style={{ fontSize: 11, color: 'var(--text-3)' }}>可随时在上方「显示」开关中单独开启想看的软件。</div>
          <button className="mini-pill on" onClick={() => setShowCfg(true)}>展开显示开关</button>
        </div>
      ) : visibleAccounts.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '22px 14px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          <Shield size={24} color="var(--emerald)" />
          <div style={{ fontSize: 12.5, fontWeight: 700 }}>
            {providers.length === 0 ? '未检测到已安装的 AI 编程软件' : '本地只读监控 · 等待首次捕获'}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-3)', lineHeight: 1.55 }}>
            {hasCodex && !hasAgy
              ? '启动或登录 Codex (GPT) 后，本面板会自动识别账号套餐与 5h / 周 / 月限额余量并归档。'
              : hasAgy && !hasCodex
                ? '启动并登录 Antigravity Desktop 后，本面板会自动识别 5h / 7天 Gemini 与 Claude 额度并归档。'
                : hasAgy && hasCodex
                  ? '已检测到本机安装的 Antigravity 与 Codex，登录对应软件后点击右上角刷新即可自动归档。'
                  : '在当前电脑安装并登录 Antigravity 或 Codex (GPT) 后，此处会自动出现对应软件的实时额度。'}
          </div>
        </div>
      ) : (
        visibleAccounts.map(a => (
          <QuotaAccountCard
            key={a.accountKey || a.email}
            account={a}
            nowMs={nowMs}
            lowThreshold={cfg.quotaLowThresholdPct ?? 20}
            privacyMask={Boolean(cfg.quotaPrivacyMask)}
            manualEnabled={Boolean(cfg.quotaManualRefreshEnabled)}
            showProviderBadge={multiApp}
            showGeminiPool={isQuotaPoolVisible(cfg, 'Gemini')}
            showClaudePool={isQuotaPoolVisible(cfg, 'Claude & GPT')}
            onUpdateMeta={onUpdateAccountMeta}
            onRemove={onRemoveAccount}
            onOpenBind={email => { setBindEmail(email); setBindJson(''); setBindErr(null); }}
            onUnbind={onUnbindManualCred}
            onManualRefresh={onManualRefreshAccount}
          />
        ))
      )}
    </div>
  );
}
