import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, CloudDownload, ExternalLink, Flame, Layers, Moon, PanelTop, Pin, RefreshCw, ShieldCheck, Sparkles, Sun, Wallet } from 'lucide-react';
import { APP_VERSION, createDefaultUpdateInfo } from '@shared/changelog';
import { isQuotaProviderVisible } from '@shared/defaults';
import type { ConnectionItem, DailyLedgerRow, DayDetailResp, MonitorConfig, MonitorSnapshot, ProxyMode, RuleItem, UpdateInfo } from '@shared/types';
import { fmtApiDisplay, fmtBytes, fmtCny, fmtRelTime, fmtSpeed, resolveApiDisplayUnit } from '../format';
import { ConnectionsTab } from './ConnectionsTab';
import { HistoryBars } from './HistoryBars';
import { HistoryTab } from './HistoryTab';
import { NodesTab } from './NodesTab';
import { CodexApiCard } from './CodexApiCard';
import { QuotaView } from './QuotaView';
import { ReleaseNotesModal } from './ReleaseNotesModal';
import { SettingsTab } from './SettingsTab';
import { Sparkline } from './Sparkline';
import asukaBg from '../assets/asuka-bg.jpg';

function AsukaClipEmblem() {
  return (
    <svg className="asuka-clips" width="22" height="12" viewBox="0 0 22 12" aria-hidden="true">
      <path d="M1 10 L4 2 L9 2 L10 10 Z" fill="#ef4444" stroke="#fff7ed" strokeWidth="1" />
      <path d="M12 10 L13 2 L18 2 L21 10 Z" fill="#ef4444" stroke="#fff7ed" strokeWidth="1" />
      <rect x="4.5" y="4.5" width="3" height="2.2" rx="0.6" fill="#fef3c7" />
      <rect x="14.5" y="4.5" width="3" height="2.2" rx="0.6" fill="#fef3c7" />
    </svg>
  );
}

interface Props {
  snap: MonitorSnapshot;
  mode: 'desktop' | 'mcp';
  theme: 'dark' | 'light' | 'asuka';
  onToggleTheme: () => void;
  onSync: () => Promise<void>;
  onUpdateConfig: (patch: Partial<MonitorConfig>) => Promise<void>;
  onSelectNode: (node: string) => Promise<void>;
  onToggleProxy: () => Promise<void>;
  onSetProxyMode: (mode: ProxyMode) => Promise<void>;
  onTestDelays: () => Promise<void>;
  onSmartSelect: (retest?: boolean) => Promise<void>;
  onProbePurity: (force?: boolean) => Promise<void>;
  onPingCurrent: () => Promise<void>;
  onUpdateNodes: () => Promise<void>;
  onLoadHistory: (days: number) => Promise<DailyLedgerRow[]>;
  onLoadDayDetail: (date: string) => Promise<DayDetailResp>;
  onLoadConnections: () => Promise<ConnectionItem[]>;
  onCloseConn: (id?: string, all?: boolean) => Promise<void>;
  onLoadRules: () => Promise<RuleItem[]>;
  onCoreOption: (patch: { allowLan?: boolean; ipv6?: boolean }) => Promise<void>;
  onFlushDns: () => Promise<void>;
  onRestartCore: () => Promise<void>;
  onSwitchProfile: (uid: string) => Promise<void>;
  onImportProfile: (name: string, url: string) => Promise<void>;
  initialView?: 'vpn' | 'quota' | 'api';
  onRefreshQuota: () => Promise<void>;
  onUpdateQuotaAccountMeta: (email: string, patch: { alias?: string; pinned?: boolean }) => Promise<void>;
  onRemoveQuotaAccount: (email: string) => Promise<void>;
  onBindManualQuotaCred: (email: string, rawJson: string) => Promise<void>;
  onUnbindManualQuotaCred: (email: string) => Promise<void>;
  onManualRefreshQuotaAccount: (email: string) => Promise<void>;
  onBindCodexApiKey?: (apiKey: string, providerKey?: string) => Promise<void>;
  onUnbindCodexApiKey?: (providerKey?: string) => Promise<void>;
  onProbeCodexApiFingerprint?: (req: import('@shared/types').FingerprintProbeRequest) => Promise<import('@shared/types').FingerprintProbeResult>;
  onOpenRecharge: () => void;
  updateInfo?: UpdateInfo;
  openChangelogReq?: boolean;
  onConsumeChangelogReq?: () => void;
  onCheckUpdates?: () => Promise<void>;
  onOpenUrl?: (url: string) => void;
  onCollapse?: () => void;
  onDrag?: (dx: number, dy: number) => void;
  onDragBegin?: () => void;
  onDragMove?: () => void;
  onDragEnd?: () => void;
  onResizeEdge?: (edge: string, dx: number, dy: number) => void;
}

export function Dashboard(props: Props) {
  const { snap, mode, theme, onToggleTheme, onSync, onUpdateConfig, onSelectNode, onToggleProxy, onSetProxyMode, onTestDelays, onSmartSelect, onProbePurity, onPingCurrent, onUpdateNodes, onLoadHistory, onLoadDayDetail, onLoadConnections, onCloseConn, onLoadRules, onCoreOption, onFlushDns, onRestartCore, onSwitchProfile, onImportProfile, initialView, onRefreshQuota, onUpdateQuotaAccountMeta, onRemoveQuotaAccount, onBindManualQuotaCred, onUnbindManualQuotaCred, onManualRefreshQuotaAccount, onBindCodexApiKey, onUnbindCodexApiKey, onProbeCodexApiFingerprint, onOpenRecharge, updateInfo, openChangelogReq, onConsumeChangelogReq, onCheckUpdates, onOpenUrl, onCollapse, onDrag, onDragBegin, onDragMove, onDragEnd, onResizeEdge } = props;
  const [view, setView] = useState<'vpn' | 'quota' | 'api'>(initialView || 'vpn');
  const hasQuotaView = (snap.aiQuota?.detectedApps?.length ?? 0) > 0;
  const apiSnap = snap.config.codexApiVisible ? (snap.aiQuota?.codexApi || null) : null;
  const modes = ['vpn', ...(hasQuotaView ? ['quota'] : []), ...(apiSnap ? ['api'] : [])] as Array<'vpn' | 'quota' | 'api'>;
  const curView = modes.includes(view) ? view : 'vpn';
  const [tab, setTab] = useState<'overview' | 'nodes' | 'conns' | 'history' | 'settings'>('overview');
  const [showChangelog, setShowChangelog] = useState(false);
  const [firstOpenLog, setFirstOpenLog] = useState(false);
  const effectiveUpdate = updateInfo || createDefaultUpdateInfo();
  const hasUnseenLog = snap.config.lastSeenVersion !== APP_VERSION;
  useEffect(() => { if (initialView) setView(initialView); }, [initialView]);
  useEffect(() => {
    if (openChangelogReq) {
      setFirstOpenLog(hasUnseenLog);
      setShowChangelog(true);
      onConsumeChangelogReq?.();
      if (hasUnseenLog) void onUpdateConfig({ lastSeenVersion: APP_VERSION });
    }
  }, [openChangelogReq]);
  const closeChangelog = () => {
    setShowChangelog(false);
    setFirstOpenLog(false);
    if (hasUnseenLog) void onUpdateConfig({ lastSeenVersion: APP_VERSION });
  };
  const [flash, setFlash] = useState(false);
  const [showSyncMenu, setShowSyncMenu] = useState(false);
  const syncMenuRef = useRef<HTMLDivElement | null>(null);
  const lastSyncRef = useRef(snap.officialSyncedAt);
  const dragRef = useRef({ active: false, lx: 0, ly: 0 });
  const rzRef = useRef({ edge: '', lx: 0, ly: 0 });

  useEffect(() => {
    if (!showSyncMenu) return;
    const onDoc = (e: MouseEvent) => {
      if (syncMenuRef.current && !syncMenuRef.current.contains(e.target as Node)) setShowSyncMenu(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [showSyncMenu]);

  useEffect(() => {
    if (snap.officialSyncedAt && snap.officialSyncedAt !== lastSyncRef.current) {
      lastSyncRef.current = snap.officialSyncedAt;
      setFlash(true);
      const t = setTimeout(() => setFlash(false), 900);
      return () => clearTimeout(t);
    }
  }, [snap.officialSyncedAt]);

  const bal = snap.estimatedBalanceCny;
  const level = bal !== null && bal <= 2 ? 'danger' : bal !== null && bal <= snap.config.lowBalanceCny ? 'warn' : '';
  const estGb = bal !== null && snap.currentPricePerGb > 0 ? bal / snap.currentPricePerGb : null;
  const balParts = bal !== null ? bal.toFixed(4).split('.') : null;

  const onHeadDown = (e: React.PointerEvent) => {
    if (mode !== 'desktop' || (!onDrag && !onDragMove) || (e.target as HTMLElement).closest('button')) return;
    dragRef.current = { active: true, lx: e.screenX, ly: e.screenY };
    onDragBegin?.();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onHeadMove = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    const dx = e.screenX - dragRef.current.lx;
    const dy = e.screenY - dragRef.current.ly;
    dragRef.current.lx = e.screenX;
    dragRef.current.ly = e.screenY;
    if (dx || dy) {
      if (onDragMove) onDragMove();
      else onDrag?.(dx, dy);
    }
  };

  const tabIdx = tab === 'overview' ? 0 : tab === 'nodes' ? 1 : tab === 'conns' ? 2 : tab === 'history' ? 3 : 4;
  const onPanelHover = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
    e.currentTarget.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
  };

  const onRzDown = (edge: string) => (e: React.PointerEvent) => {
    if (!onResizeEdge) return;
    e.stopPropagation();
    rzRef.current = { edge, lx: e.screenX, ly: e.screenY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onRzMove = (e: React.PointerEvent) => {
    if (!rzRef.current.edge || !onResizeEdge) return;
    const dx = e.screenX - rzRef.current.lx;
    const dy = e.screenY - rzRef.current.ly;
    rzRef.current.lx = e.screenX;
    rzRef.current.ly = e.screenY;
    if (dx || dy) onResizeEdge(rzRef.current.edge, dx, dy);
  };
  const onRzUp = () => { rzRef.current.edge = ''; };

  return (
    <div className={mode === 'desktop' ? 'panel-wrap' : ''} style={mode === 'mcp' ? { height: '100%' } : undefined}>
      <div className={`panel ${mode === 'mcp' ? 'mcp-mode' : ''}`} onMouseMove={onPanelHover}>
        {theme === 'asuka' && (
          <>
            <div className="asuka-art" style={{ backgroundImage: `url(${asukaBg})` }} />
            <div className="asuka-art-scrim" />
          </>
        )}
        {mode === 'desktop' && onResizeEdge && (['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'] as const).map(edge => (
          <div key={edge} className={`rz rz-${edge}`} onPointerDown={onRzDown(edge)} onPointerMove={onRzMove} onPointerUp={onRzUp} />
        ))}
        <div
          className={`p-head ${mode === 'mcp' ? 'no-drag' : ''}`}
          onPointerDown={onHeadDown}
          onPointerMove={onHeadMove}
          onPointerUp={() => { if (dragRef.current.active) { dragRef.current.active = false; onDragEnd?.(); } }}
        >
          <div className="p-brand">
            <div className={`beacon ${!snap.connected ? 'offline' : level} ${snap.proxyDownBps > 200 * 1024 ? 'fast' : ''}`}>
              <div className="beacon-ring" /><div className="beacon-dot" />
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="p-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {theme === 'asuka' && <AsukaClipEmblem />}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{snap.profileName || 'ClashDock'}</span>
                <button
                  type="button"
                  className={`p-ver-pill tabular ${effectiveUpdate.hasUpdate ? 'has-new' : ''}`}
                  onClick={() => { setFirstOpenLog(false); setShowChangelog(true); }}
                  title={effectiveUpdate.hasUpdate ? `发现新版本 v${effectiveUpdate.latestVersion} · 点击查看更新公告` : `ClashDock v${APP_VERSION} · 点击查看更新公告与历史版本`}
                >
                  {(effectiveUpdate.hasUpdate || hasUnseenLog) && <span className="p-ver-dot" />}
                  {effectiveUpdate.hasUpdate ? `新版 v${effectiveUpdate.latestVersion}` : `v${APP_VERSION}`}
                </button>
              </div>
              <div className="p-sub">
                {snap.connected
                  ? `${snap.coreMode === 'standalone' ? '独立内核' : '联动 Verge'} ${snap.clashVersion} · ${snap.activeProxyConns} 连接`
                  : (snap.kernelError || '未连接代理内核 · 请启动 Clash 或检查设置')}
              </div>
            </div>
          </div>
          <div className="p-actions">
            <button className="icon-btn" onClick={() => void (curView !== 'vpn' ? onRefreshQuota() : onSync())} title={curView !== 'vpn' ? '刷新 AI 额度 / API 账单' : '同步官方余额'}>
              <RefreshCw size={14} className={(curView !== 'vpn' ? snap.aiQuota?.syncing : snap.syncing) ? 'spin' : ''} />
            </button>
            <button className="icon-btn" onClick={onToggleTheme} title={`切换主题（当前：${theme === 'asuka' ? '明日香 EVA-02' : theme === 'light' ? '浅色' : '深色'}）`}>
              {theme === 'asuka' ? <Flame size={14} color="#fb923c" /> : theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>
            <button
              className={`icon-btn ${snap.config.glassStyle === 'frosted' ? 'active' : ''}`}
              title={snap.config.glassStyle === 'frosted' ? '当前：iOS 经典毛玻璃（点此切回液态玻璃）' : '当前：iOS 液态玻璃（点此切经典毛玻璃）'}
              onClick={() => void onUpdateConfig({ glassStyle: snap.config.glassStyle === 'frosted' ? 'liquid' : 'frosted' })}
            >{snap.config.glassStyle === 'frosted' ? <Layers size={14} /> : <Sparkles size={14} />}</button>
            {mode === 'desktop' && (
              <>
                <button
                  className={`icon-btn ${snap.config.dynamicIsland ? 'active' : ''}`}
                  title={snap.config.dynamicIsland ? '灵动岛模式已开启（顶栏居中吸附，点此恢复自由拖动）' : '开启灵动岛模式（吸附屏幕上方正中）'}
                  onClick={() => void onUpdateConfig({ dynamicIsland: !snap.config.dynamicIsland })}
                ><PanelTop size={14} /></button>
                <button
                  className={`icon-btn ${snap.config.panelAlwaysOnTop ? 'active' : ''}`}
                  title={snap.config.panelAlwaysOnTop ? '放大后已置顶（点此允许被其他程序覆盖）' : '放大后不置顶（点此固定置顶）'}
                  onClick={() => void onUpdateConfig({ panelAlwaysOnTop: !snap.config.panelAlwaysOnTop })}
                ><Pin size={14} /></button>
                <button className="icon-btn" onClick={onCollapse} title="折叠为小胶囊"><ChevronUp size={15} /></button>
              </>
            )}
          </div>
        </div>

        <div className="p-body">
          {effectiveUpdate.hasUpdate && (
            <button type="button" className="update-banner" onClick={() => { setFirstOpenLog(false); setShowChangelog(true); }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <Sparkles size={13} color="var(--cyan)" style={{ flex: '0 0 auto' }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  发现新版本 <b className="tabular">v{effectiveUpdate.latestVersion}</b> · 点击查看更新亮点
                </span>
              </span>
              <span className="mini-pill on" style={{ flex: '0 0 auto' }}>查看</span>
            </button>
          )}
          {modes.length > 1 && (
          <div className="mode-switch" style={{ '--n': modes.length } as React.CSSProperties}>
            <div className="mode-slider" style={{ transform: `translateX(${Math.max(0, modes.indexOf(curView)) * 100}%)` }} />
            <button className={`mode-btn ${curView === 'vpn' ? 'on' : ''}`} onClick={() => setView('vpn')}>
              梯子监控
            </button>
            {hasQuotaView && (
            <button className={`mode-btn ${curView === 'quota' ? 'on' : ''}`} onClick={() => setView('quota')}>
              {(() => {
                const apps = snap.aiQuota.detectedApps.filter(p => isQuotaProviderVisible(snap.config, p));
                return apps.length === 1 && apps[0] === 'codex' ? 'Codex 订阅' : '订阅额度';
              })()}
              {(() => {
                const apps = snap.aiQuota.detectedApps.filter(p => isQuotaProviderVisible(snap.config, p));
                const parts = apps.map(prov => {
                  const list = (snap.aiQuota.accounts || []).filter(x => x.provider === prov);
                  const a = list.find(x => x.isActive) || list[0];
                  const pct = a?.primaryBottleneckPct ?? a?.geminiBottleneckPct ?? null;
                  if (pct === null) return null;
                  const lbl = apps.length > 1 ? (prov === 'codex' ? 'G' : 'A') : (a?.primaryBottleneckLabel || '');
                  return modes.length >= 3 ? `${lbl}${Math.round(pct)}%` : `${lbl ? `${lbl} ` : ''}${Math.round(pct)}%`;
                }).filter(Boolean);
                return parts.length > 0 ? <span className="mode-badge tabular">{parts.join(modes.length >= 3 ? '/' : ' · ')}</span> : null;
              })()}
            </button>
            )}
            {apiSnap && (
              <button className={`mode-btn ${curView === 'api' ? 'on' : ''}`} onClick={() => setView('api')}>
                API 账单
                <span className="mode-badge tabular">
                  {(() => {
                    const u = resolveApiDisplayUnit(snap.config, apiSnap);
                    if (apiSnap.estimatedBalanceUsd !== null) return fmtApiDisplay(apiSnap.estimatedBalanceCny, apiSnap.estimatedBalanceUsd, u, 2);
                    return (apiSnap.configured || apiSnap.totalRequests > 0) ? `今${fmtApiDisplay(apiSnap.todayCostCny, apiSnap.todayCostUsd, u, 2)}` : '待配置';
                  })()}
                </span>
              </button>
            )}
          </div>
          )}

          {curView === 'api' && apiSnap ? (
            <CodexApiCard
              api={apiSnap}
              config={snap.config}
              onUpdateConfig={onUpdateConfig}
              onBindKey={async (k, pk) => { await onBindCodexApiKey?.(k, pk); }}
              onUnbindKey={async (pk) => { await onUnbindCodexApiKey?.(pk); }}
              onProbeFingerprint={onProbeCodexApiFingerprint}
              onOpenUrl={u => (onOpenUrl ? onOpenUrl(u) : window.open(u, '_blank', 'noopener'))}
            />
          ) : curView === 'quota' ? (
            <QuotaView
              snap={snap}
              onUpdateConfig={onUpdateConfig}
              onRefreshQuota={onRefreshQuota}
              onUpdateAccountMeta={onUpdateQuotaAccountMeta}
              onRemoveAccount={onRemoveQuotaAccount}
              onBindManualCred={onBindManualQuotaCred}
              onUnbindManualCred={onUnbindManualQuotaCred}
              onManualRefreshAccount={onManualRefreshQuotaAccount}
            />
          ) : (
            <>
          <div className={`hero ${level}`} style={showSyncMenu ? { zIndex: 35 } : undefined}>
            <div className="hero-clip">{flash && <div className="liquid-sweep" />}</div>
            <div className="hero-top">
              <span className="hero-label">
                <ShieldCheck size={13} color="var(--emerald)" />
                实时预估余额 {snap.accountStatus ? `· ${snap.accountStatus}` : ''}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <div className="api-scope-wrap" ref={syncMenuRef}>
                  <button
                    type="button"
                    className={`mini-pill tabular ${showSyncMenu ? 'on' : ''}`}
                    style={{ fontSize: 9.5, padding: '2px 7px' }}
                    title="点击展开选择官方余额自动同步周期（纯余额拉取，不重载节点或断开代理）"
                    onClick={() => setShowSyncMenu(v => !v)}
                  >
                    <span>每{Math.max(1, Math.round(snap.config.syncIntervalMin || 2))}分 · {fmtRelTime(snap.officialSyncedAt)}</span>
                    <ChevronDown size={10} />
                  </button>
                  {showSyncMenu && (
                    <div className="api-scope-menu tabular" style={{ minWidth: 196 }}>
                      {[
                        { min: 1, label: '每 1 分钟', desc: '多端准实时（电脑 + 手机）' },
                        { min: 2, label: '每 2 分钟', desc: '均衡推荐 · 防接口限流' },
                        { min: 5, label: '每 5 分钟', desc: '轻量同步 · 低频稳妥' },
                        { min: 10, label: '每 10 分钟', desc: '常规模式 · 定时校准' }
                      ].map(opt => {
                        const cur = Math.max(1, Math.round(snap.config.syncIntervalMin || 2));
                        return (
                          <button
                            key={opt.min}
                            type="button"
                            className={`api-scope-item ${cur === opt.min ? 'on' : ''}`}
                            onClick={() => { setShowSyncMenu(false); void onUpdateConfig({ syncIntervalMin: opt.min }); }}
                          >
                            <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                              <span>{opt.label}</span>
                              <span style={{ fontSize: 9.5, color: 'var(--text-3)', fontWeight: 400 }}>{opt.desc}</span>
                            </span>
                            {cur === opt.min && <Check size={12} />}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        className="api-scope-item"
                        style={{ borderTop: '1px solid var(--glass-border-soft)', marginTop: 2, paddingTop: 6, color: 'var(--cyan)', fontWeight: 700 }}
                        onClick={() => { setShowSyncMenu(false); void onSync(); }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><RefreshCw size={11} /> 立即同步官方余额</span>
                      </button>
                    </div>
                  )}
                </div>
                <button
                  className={`mini-pill ${level ? 'on' : ''}`}
                  onClick={() => (snap.config.rechargeUrl ? onOpenRecharge() : setTab('settings'))}
                  title={snap.config.rechargeUrl ? `打开充值页面 (${snap.config.rechargeUrl})` : '点击前往设置填写机场充值地址'}
                  style={level ? { color: level === 'danger' ? 'var(--rose)' : 'var(--amber)', borderColor: level === 'danger' ? 'rgba(251,113,133,0.55)' : 'rgba(251,191,36,0.55)' } : undefined}
                >
                  <Wallet size={11} /> 充值 <ExternalLink size={10} />
                </button>
              </div>
            </div>
            <div className={`hero-bal tabular ${flash ? 'calib-flash' : ''}`}>
              {balParts ? (
                <>¥{balParts[0]}.{balParts[1].slice(0, 2)}<small>{balParts[1].slice(2)}</small></>
              ) : '--'}
            </div>
            <div style={{ marginTop: 6 }}>
              <Sparkline data={snap.speedHistory} color={level === 'danger' ? '#fb7185' : level === 'warn' ? '#fbbf24' : theme === 'asuka' ? '#fb923c' : '#38bdf8'} />
            </div>
            <div className="hero-foot tabular">
              <span>{estGb !== null ? `按当前节点约可用 ${estGb.toFixed(1)} GB` : '等待余额校准'}</span>
              <span>代理 ↓{fmtSpeed(snap.proxyDownBps)} · ↑{fmtSpeed(snap.proxyUpBps)}</span>
            </div>
          </div>

          {!snap.connected && (
            <div className="alert-pill warn" style={{ justifyContent: 'space-between' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={13} />
                <span>{snap.kernelError ? `${snap.kernelError}：请启动 Clash Verge，或在设置中配置内核/API` : '正在连接 Clash / Mihomo 内核，若未安装请先启动 Clash 客户端'}</span>
              </span>
              <button className="mini-pill" onClick={() => setTab('settings')} style={{ flex: '0 0 auto' }}>设置</button>
            </div>
          )}
          {level && (
            <div className={`alert-pill ${level}`} style={{ justifyContent: 'space-between' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={13} />
                <span><b>余额预警</b>：剩余 {fmtCny(bal, 2)}（低于 ¥{snap.config.lowBalanceCny}）</span>
              </span>
              <button className="mini-pill on" onClick={onOpenRecharge} style={{ flex: '0 0 auto' }}>
                立即充值 <ExternalLink size={10} />
              </button>
            </div>
          )}
          {snap.lastSyncError && (
            <div className="alert-pill" style={{ justifyContent: 'space-between' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={13} /><span>{snap.lastSyncError}</span>
              </span>
              <button className="mini-pill" onClick={() => void onSync()} disabled={snap.syncing} style={{ flex: '0 0 auto' }}>
                {snap.syncing ? '重试中…' : '重试'}
              </button>
            </div>
          )}
          {snap.alerts.filter(a => !level || !a.id.startsWith('low-bal')).slice(0, 1).map(a => (
            <div key={a.id} className={`alert-pill ${a.level}`}>
              <AlertTriangle size={13} /><span><b>{a.title}</b>：{a.message}</span>
            </div>
          ))}

          <div className="kpi-grid">
            <div className="kpi">
              <div className="kpi-k">今日代理花费</div>
              <div className="kpi-v tabular" style={{ color: 'var(--cyan)' }}>{fmtCny(snap.todayCostCny, 3)}</div>
              <div className="kpi-s tabular">{fmtBytes(snap.todayBytes)}</div>
            </div>
            <div className="kpi">
              <div className="kpi-k">本月累计</div>
              <div className="kpi-v tabular">{fmtCny(snap.monthCostCny, 2)}</div>
              <div className="kpi-s tabular">{fmtBytes(snap.monthBytes)}</div>
            </div>
            <div className="kpi" onClick={() => void onPingCurrent()} style={{ cursor: 'pointer' }} title="点击立即重测当前节点延迟">
              <div className="kpi-k" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>当前节点</span>
                <span className="tabular" style={{ fontWeight: 700, color: snap.currentNodeDelayMs === -1 ? 'var(--rose)' : !snap.currentNodeDelayMs ? 'var(--text-3)' : snap.currentNodeDelayMs < 150 ? 'var(--emerald)' : snap.currentNodeDelayMs < 350 ? 'var(--amber)' : 'var(--rose)' }}>
                  {snap.currentNodeDelayMs === -1 ? '超时' : snap.currentNodeDelayMs ? `${snap.currentNodeDelayMs}ms` : '--'}
                </span>
              </div>
              <div className="kpi-v tabular" style={{ display: 'flex', alignItems: 'center', gap: 5, color: snap.isHighPriceNode ? 'var(--amber)' : 'var(--emerald)' }}>
                <span>¥{snap.currentPricePerGb.toFixed(2)}/G</span>
                {typeof snap.currentPurityScore === 'number' && (
                  <span
                    title={`${snap.currentExitIp || ''} · ${snap.currentPurityDetail}`}
                    style={{ fontSize: 9.5, fontWeight: 700, padding: '1px 5px', borderRadius: 99, background: 'rgba(52,211,153,0.16)', color: snap.currentPurityScore >= 80 ? 'var(--emerald)' : snap.currentPurityScore >= 60 ? 'var(--cyan)' : 'var(--amber)' }}
                  >纯{snap.currentPurityScore}</span>
                )}
              </div>
              <div className="kpi-s" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={snap.currentNode}>
                {snap.currentNode || '未选择'}
              </div>
            </div>
          </div>

          <div className="ctrl-bar">
            <button
              type="button" role="switch" aria-checked={snap.systemProxyEnabled}
              className={`ios-switch ${snap.systemProxyEnabled ? 'on' : ''}`}
              onClick={() => void onToggleProxy()}
              title={snap.systemProxyEnabled ? '系统代理已开启（点击滑动关闭）' : '系统代理已关闭（点击滑动开启）'}
            ><span className="ios-switch-thumb" /></button>
            <div style={{ display: 'flex', gap: 3, marginLeft: 'auto' }}>
              {([['rule', '规则'], ['global', '全局'], ['direct', '直连']] as const).map(([m, label]) => (
                <button key={m} className={`mini-pill ${snap.proxyMode === m ? 'on' : ''}`} onClick={() => void onSetProxyMode(m)}>{label}</button>
              ))}
              <button className="mini-pill" onClick={() => void onUpdateNodes()} title="更新订阅与节点列表">
                <CloudDownload size={11} className={snap.updatingNodes ? 'cloud-bob' : ''} />
              </button>
            </div>
          </div>

          <div className="tabs">
            <div className="tab-slider" style={{ transform: `translateX(${tabIdx * 100}%)` }} />
            <button className={`tab ${tab === 'overview' ? 'on' : ''}`} onClick={() => setTab('overview')}>总览</button>
            <button className={`tab ${tab === 'nodes' ? 'on' : ''}`} onClick={() => setTab('nodes')}>节点</button>
            <button className={`tab ${tab === 'conns' ? 'on' : ''}`} onClick={() => setTab('conns')}>连接</button>
            <button className={`tab ${tab === 'history' ? 'on' : ''}`} onClick={() => setTab('history')}>历史</button>
            <button className={`tab ${tab === 'settings' ? 'on' : ''}`} onClick={() => setTab('settings')}>设置</button>
          </div>

          {tab === 'overview' && (
            <>
              <div className="card">
                <div className="card-h">
                  <span>近 14 日消费趋势</span>
                  <span style={{ fontSize: 10.5, color: 'var(--text-3)' }}>直连 ↓{fmtSpeed(snap.directDownBps)} 已剔除</span>
                </div>
                <HistoryBars rows={snap.dailyHistory} />
              </div>
              <div className="card">
                <div className="card-h"><span>今日分节点消耗</span><span>{snap.nodeBreakdown.length} 节点</span></div>
                {snap.nodeBreakdown.length === 0 ? (
                  <div style={{ fontSize: 11.5, color: 'var(--text-3)', padding: '8px 0', textAlign: 'center' }}>今日暂无已计费代理流量</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {snap.nodeBreakdown.slice(0, 6).map(n => (
                      <div key={n.node} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
                        <span className="node-name">{n.node}</span>
                        <span className="tabular" style={{ color: 'var(--text-3)' }}>{fmtBytes(n.totalBytes)}</span>
                        <span className="tabular" style={{ color: 'var(--cyan)', fontWeight: 600, minWidth: 52, textAlign: 'right' }}>{fmtCny(n.costCny, 3)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'conns' && (
            <ConnectionsTab onLoadConnections={onLoadConnections} onCloseConn={onCloseConn} onLoadRules={onLoadRules} />
          )}

          {tab === 'history' && (
            <HistoryTab fallbackRows={snap.dailyHistory} onLoadHistory={onLoadHistory} onLoadDayDetail={onLoadDayDetail} />
          )}

          {tab === 'nodes' && (
            <NodesTab
              snap={snap}
              onSelectNode={onSelectNode}
              onTestDelays={onTestDelays}
              onSmartSelect={onSmartSelect}
              onProbePurity={onProbePurity}
              onUpdateConfig={onUpdateConfig}
              onUpdateNodes={onUpdateNodes}
              onSwitchProfile={onSwitchProfile}
              onImportProfile={onImportProfile}
              onOverridePrice={async (node, price) => {
                const next = { ...snap.config.nodePriceOverrides };
                if (price === null) delete next[node]; else next[node] = price;
                await onUpdateConfig({ nodePriceOverrides: next });
              }}
            />
          )}

          {tab === 'settings' && (
            <SettingsTab
              snap={snap}
              config={snap.config}
              isDesktop={mode === 'desktop'}
              updateInfo={effectiveUpdate}
              onOpenChangelog={() => { setFirstOpenLog(false); setShowChangelog(true); }}
              onCheckUpdates={onCheckUpdates}
              onSave={onUpdateConfig}
              onCoreOption={onCoreOption}
              onFlushDns={onFlushDns}
              onRestartCore={onRestartCore}
            />
          )}
            </>
          )}
        </div>
        {showChangelog && (
          <ReleaseNotesModal
            updateInfo={effectiveUpdate}
            isFirstOpen={firstOpenLog}
            onClose={closeChangelog}
            onCheckUpdates={onCheckUpdates}
            onOpenUrl={url => (onOpenUrl ? onOpenUrl(url) : window.open(url, '_blank', 'noopener'))}
          />
        )}
      </div>
    </div>
  );
}
