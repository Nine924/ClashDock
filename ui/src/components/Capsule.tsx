import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { isQuotaCapsuleProviderVisible, resolveCapsuleItems } from '@shared/defaults';
import type { MonitorSnapshot } from '@shared/types';
import { parseNodeRegion } from '@shared/region';
import { fmtApiDisplay, fmtCny, fmtSpeed, resolveApiDisplayUnit } from '../format';

interface Props {
  snap: MonitorSnapshot;
  theme?: 'dark' | 'light' | 'asuka';
  scale?: number;
  hasUpdateBadge?: boolean;
  updateBadgeTitle?: string;
  onExpand: () => void;
  onExpandQuota?: () => void;
  onExpandApi?: () => void;
  onSync: () => void;
  onToggleProxy: () => void;
  onPingCurrent: () => void;
  onDrag: (dx: number, dy: number) => void;
  onDragBegin?: () => void;
  onDragMove?: () => void;
  onDragEnd?: () => void;
  onResizeCapsule: (edge: string, dx: number, dy: number) => void;
}

export function Capsule({ snap, theme, scale = 1, hasUpdateBadge, updateBadgeTitle, onExpand, onExpandQuota, onExpandApi, onSync, onToggleProxy, onPingCurrent, onDrag, onDragBegin, onDragMove, onDragEnd, onResizeCapsule }: Props) {
  const [flash, setFlash] = useState(false);
  const [tucked, setTucked] = useState(false);
  const tuckTimer = useRef<number | null>(null);
  const capRef = useRef<HTMLDivElement | null>(null);
  const lastSyncRef = useRef<number | null>(snap.officialSyncedAt);
  const dragRef = useRef<{ active: boolean; moved: boolean; lx: number; ly: number }>({
    active: false, moved: false, lx: 0, ly: 0
  });
  const rzRef = useRef({ edge: '', lx: 0, ly: 0 });

  useEffect(() => {
    if (snap.officialSyncedAt && snap.officialSyncedAt !== lastSyncRef.current) {
      lastSyncRef.current = snap.officialSyncedAt;
      setFlash(true);
      const t = setTimeout(() => setFlash(false), 900);
      return () => clearTimeout(t);
    }
  }, [snap.officialSyncedAt]);

  const bal = snap.estimatedBalanceCny;
  const low = bal !== null && bal <= snap.config.lowBalanceCny;
  const crit = bal !== null && bal <= 2;
  const speed = snap.proxyDownBps + snap.proxyUpBps;
  const level = !snap.connected || !snap.systemProxyEnabled ? 'offline' : crit ? 'danger' : low ? 'warn' : '';
  const estGb = bal !== null && snap.currentPricePerGb > 0 ? bal / snap.currentPricePerGb : null;
  const region = parseNodeRegion(snap.currentNode);

  const island = Boolean(snap.config.dynamicIsland);
  const autoHide = Boolean(snap.config.autoHideTop);
  const capScale = Math.max(0.55, Math.min(1.35, scale || 1));
  const items = resolveCapsuleItems(snap.config);

  useEffect(() => {
    const el = capRef.current;
    if (!el) return;
    const report = () => {
      const w = Math.ceil(el.offsetWidth);
      if (w > 40) window.vpnBridge?.reportCapsuleWidth?.(w);
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cancelTuck = () => {
    if (tuckTimer.current !== null) { window.clearTimeout(tuckTimer.current); tuckTimer.current = null; }
  };
  const scheduleTuck = (ms = 700) => {
    cancelTuck();
    if (!autoHide || dragRef.current.active || rzRef.current.edge) return;
    tuckTimer.current = window.setTimeout(() => setTucked(true), ms);
  };
  const reveal = () => { cancelTuck(); setTucked(false); };
  useEffect(() => {
    if (!autoHide) { cancelTuck(); setTucked(false); return; }
    scheduleTuck(1200);
    return cancelTuck;
  }, [autoHide]);
  useEffect(() => {
    if (autoHide && tucked) (window as any).vpnBridge?.setIgnoreMouse?.(true);
  }, [autoHide, tucked]);
  const detectedApps = snap.aiQuota?.detectedApps || [];
  const visibleCapsuleApps = detectedApps.filter(prov => isQuotaCapsuleProviderVisible(snap.config, prov));
  const showQuota = visibleCapsuleApps.length > 0;
  const qLow = snap.config.quotaLowThresholdPct ?? 20;
  const toneOf = (pct: number | null) => pct === null ? '' : pct <= Math.max(5, Math.round(qLow / 2)) ? 'danger' : pct <= qLow ? 'warn' : 'ok';
  const quotaBadges = showQuota ? visibleCapsuleApps.map(prov => {
    const list = (snap.aiQuota?.accounts || []).filter(a => a.provider === prov);
    const acc = list.find(a => a.isActive) || list[0];
    const pct = acc ? (acc.primaryBottleneckPct ?? acc.geminiBottleneckPct ?? null) : null;
    const winLbl = acc?.primaryBottleneckLabel || (acc?.geminiBottleneckWindow === 'weekly' ? '周' : acc?.geminiBottleneckWindow === '5h' ? '5h' : null);
    const shortLbl = visibleCapsuleApps.length > 1
      ? (prov === 'codex' ? 'GPT' : 'AGY')
      : (prov === 'codex' ? (winLbl ? `G·${winLbl}` : 'GPT') : (winLbl || 'AGY'));
    const tip = prov === 'codex'
      ? (acc ? `${acc.alias || acc.email} · ${acc.tierLabel} (${acc.isActive ? '在线' : '快照'})\nCodex 余量：${pct !== null ? Math.round(pct) + '%' : '--'}${winLbl ? ` (${winLbl}池)` : ''}\n点击展开查看 Codex (GPT) 完整额度` : 'Codex (GPT) 等待同步 · 点击展开')
      : (acc ? `${acc.alias || acc.email} (${acc.isActive ? '活跃' : '快照'})\nAGY Gemini：${pct !== null ? Math.round(pct) + '%' : '--'}${winLbl ? ` (${winLbl}池)` : ''}\n点击展开查看 Antigravity 完整额度` : 'Antigravity 等待连接 · 点击展开');
    return { prov, pct, tone: toneOf(pct), shortLbl, tip };
  }) : [];

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, .cap-rz')) return;
    cancelTuck();
    dragRef.current = { active: true, moved: false, lx: e.screenX, ly: e.screenY };
    onDragBegin?.();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    const dx = e.screenX - dragRef.current.lx;
    const dy = e.screenY - dragRef.current.ly;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragRef.current.moved = true;
    if (dragRef.current.moved && (dx || dy)) {
      dragRef.current.lx = e.screenX;
      dragRef.current.ly = e.screenY;
      if (onDragMove) onDragMove();
      else if (!island) onDrag(dx, dy);
    }
  };
  const onPointerUp = () => {
    const wasClick = dragRef.current.active && !dragRef.current.moved;
    const wasMoved = dragRef.current.active && dragRef.current.moved;
    dragRef.current.active = false;
    if (wasMoved) onDragEnd?.();
    if (wasClick) onExpand();
  };
  const onRzDown = (edge: string) => (e: React.PointerEvent) => {
    e.stopPropagation();
    rzRef.current = { edge, lx: e.screenX, ly: e.screenY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onRzMove = (e: React.PointerEvent) => {
    if (!rzRef.current.edge) return;
    const dx = e.screenX - rzRef.current.lx;
    const dy = e.screenY - rzRef.current.ly;
    rzRef.current.lx = e.screenX;
    rzRef.current.ly = e.screenY;
    if (dx || dy) onResizeCapsule(rzRef.current.edge, dx, dy);
  };
  const onRzUp = () => { rzRef.current.edge = ''; };

  const onGlassHover = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
    e.currentTarget.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
  };

  const codexApi = snap.config.codexApiVisible && snap.aiQuota?.codexApi?.configured ? snap.aiQuota.codexApi : null;
  const showCodexApiPill = Boolean(codexApi && items.codexApi);
  const apiLow = Math.max(0, Number(snap.config.codexApiLowBalanceUsd) || 2);
  const apiBal = codexApi?.estimatedBalanceUsd ?? null;
  const apiUnit = resolveApiDisplayUnit(snap.config, codexApi);
  const apiBudget = Math.max(0, Number(snap.config.codexApiDailyBudgetCny) || 0);
  const apiTodayCny = codexApi?.todayCostCny ?? 0;
  const apiTone = apiBal !== null
    ? (apiBal <= apiLow * 0.35 ? 'danger' : apiBal <= apiLow ? 'warn' : 'ok')
    : (apiBudget > 0 && apiTodayCny >= apiBudget ? (apiTodayCny >= apiBudget * 1.5 ? 'danger' : 'warn') : '');
  const hasLeft = items.proxyDot || items.balance || theme === 'asuka';
  const hasRight = items.todayCost || items.speed || items.region || items.price || items.delay || quotaBadges.length > 0 || showCodexApiPill;

  return (
    <div className={`capsule-wrap ${island ? 'island' : ''} ${autoHide ? 'autohide' : ''}`}>
      {autoHide && tucked && (
        <div className="peek-strip" onMouseEnter={reveal} onClick={reveal} title="悬停弹出 ClashDock">
          <div className="peek-bar" />
        </div>
      )}
      <div
        ref={capRef}
        className={`capsule ${level} ${island ? 'island' : ''} ${autoHide && tucked ? 'tucked' : ''}`}
        style={{ zoom: capScale } as React.CSSProperties}
        onMouseEnter={reveal}
        onMouseLeave={() => scheduleTuck(700)}
        onMouseMove={onGlassHover}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        title={`${island ? '灵动岛模式（横向拖动可切副屏）· ' : '拖动可自由跨屏移动 · '}点击展开详情 · 拖动边缘缩放${estGb ? ` · 约可用 ${estGb.toFixed(1)} GB` : ''}`}
      >
        {(['w', 'e', 's', 'sw', 'se'] as const).map(edge => (
          <div key={edge} className={`cap-rz cap-rz-${edge}`} onPointerDown={onRzDown(edge)} onPointerMove={onRzMove} onPointerUp={onRzUp} />
        ))}
        {flash && <div className="liquid-sweep" />}
        {items.proxyDot && (
          <button
            onClick={e => { e.stopPropagation(); onToggleProxy(); }}
            title={snap.systemProxyEnabled ? '梯子已开启（点击一键关闭系统代理）' : '梯子已关闭（点击一键开启系统代理）'}
            style={{ border: 'none', background: 'transparent', padding: 4, margin: -4, cursor: 'pointer', display: 'grid', placeItems: 'center', zIndex: 2 }}
          >
            <div className={`beacon ${level} ${speed > 200 * 1024 ? 'fast' : ''}`}>
              <div className="beacon-ring" />
              <div className="beacon-dot" />
            </div>
          </button>
        )}
        {theme === 'asuka' && (
          <svg className="asuka-clips" width="18" height="10" viewBox="0 0 22 12" aria-hidden="true">
            <path d="M1 10 L4 2 L9 2 L10 10 Z" fill="#ef4444" stroke="#fff7ed" strokeWidth="1.1" />
            <path d="M12 10 L13 2 L18 2 L21 10 Z" fill="#ef4444" stroke="#fff7ed" strokeWidth="1.1" />
          </svg>
        )}
        {items.balance && <span className={`cap-bal tabular ${flash ? 'calib-flash' : ''}`}>{fmtCny(bal, 2)}</span>}
        {hasLeft && hasRight && <span className="cap-sep" />}
        {hasRight && (
        <div className="cap-meta tabular">
          {items.todayCost && <span className="cap-today" title="今日代理花费">今 {fmtCny(snap.todayCostCny, 2)}</span>}
          {items.speed && <span className="cap-speed" title="实时代理网速（已剔除直连）">↓{fmtSpeed(snap.proxyDownBps)}</span>}
          {items.region && (
            <span
              className="cap-region"
              title={`当前节点：${snap.currentNode || '未选择'}${snap.currentExitIp ? ` · ${snap.currentExitIp}` : ''}${typeof snap.currentPurityScore === 'number' ? ` · 纯净度 ${snap.currentPurityScore}` : ''}`}
            >
              {region.flag} {region.label}
            </span>
          )}
          {items.price && (
            <span className={`cap-price ${snap.isHighPriceNode ? 'high' : ''}`} title={snap.currentNode || '当前节点'}>
              ¥{snap.currentPricePerGb.toFixed(2)}/G
            </span>
          )}
          {items.delay && (
            <button
              onClick={e => { e.stopPropagation(); onPingCurrent(); }}
              title={`当前节点延迟：${snap.currentNodeDelayMs === -1 ? '超时（可能断联）' : snap.currentNodeDelayMs ? `${snap.currentNodeDelayMs}ms` : '检测中'} · 点击立即重测`}
              className="cap-delay tabular"
              style={{
                color: snap.currentNodeDelayMs === -1 ? 'var(--rose)' : !snap.currentNodeDelayMs ? 'var(--text-3)' : snap.currentNodeDelayMs < 150 ? 'var(--emerald)' : snap.currentNodeDelayMs < 350 ? 'var(--amber)' : 'var(--rose)',
                borderColor: snap.currentNodeDelayMs === -1 ? 'rgba(251,113,133,0.5)' : undefined
              }}
            >
              {snap.currentNodeDelayMs === -1 ? '超时' : snap.currentNodeDelayMs ? `${snap.currentNodeDelayMs}ms` : '--'}
            </button>
          )}
          {showCodexApiPill && codexApi && (
            <button
              onClick={e => { e.stopPropagation(); (onExpandApi || onExpandQuota || onExpand)(); }}
              className={`cap-api-pill tabular ${apiTone}`}
              title={`${codexApi.providerName}${codexApi.sources?.length ? ` · ${codexApi.sources.map(s => s.shortLabel).join(' + ')}` : ''}\n${apiBal !== null ? `预估余额：${fmtApiDisplay(codexApi.estimatedBalanceCny, apiBal, apiUnit, 2)}\n` : '模式：纯本地日志推算（零 Key 请求）\n'}今日花费：${fmtApiDisplay(codexApi.todayCostCny, codexApi.todayCostUsd, apiUnit, 2)} · ${codexApi.todayRequests}次\n点击展开查看 API 账单`}
            >
              <span className="cap-api-tag">API</span>
              <span>{apiBal !== null ? fmtApiDisplay(codexApi.estimatedBalanceCny, apiBal, apiUnit, 2) : `今${fmtApiDisplay(codexApi.todayCostCny, codexApi.todayCostUsd, apiUnit, 2)}`}</span>
            </button>
          )}
          {quotaBadges.map(b => {
            const p = b.pct !== null ? Math.max(0, Math.min(100, b.pct)) : 0;
            const rounded = b.pct !== null ? Math.round(b.pct) : null;
            const r = 8.1, c = 2 * Math.PI * r, dash = c * (1 - p / 100);
            return (
              <button
                key={b.prov}
                onClick={e => { e.stopPropagation(); (onExpandQuota || onExpand)(); }}
                title={b.tip}
                className={`cap-quota-pill tabular ${b.tone} ${b.prov}`}
              >
                <span className="cap-mini-ring">
                  <svg width="19" height="19" viewBox="0 0 20 20" aria-hidden="true">
                    <circle className="cap-ring-bg" cx="10" cy="10" r={r} strokeWidth="2.1" />
                    {b.pct !== null && (
                      <circle className={`cap-ring-fg ${b.tone}`} cx="10" cy="10" r={r} strokeWidth="2.1" strokeDasharray={c} strokeDashoffset={dash} transform="rotate(-90 10 10)" />
                    )}
                  </svg>
                  <span className={`cap-ring-val ${rounded !== null && rounded >= 100 ? 'three' : ''}`}>
                    {rounded !== null ? rounded : '--'}
                  </span>
                </span>
                <span className="cap-ring-lbl">{b.shortLbl}</span>
              </button>
            );
          })}
        </div>
        )}
        {items.syncBtn && (
          <button className="cap-btn" onClick={onSync} title="同步官方余额">
            <RefreshCw size={12} className={snap.syncing ? 'spin' : ''} />
          </button>
        )}
        <button className="cap-btn" onClick={onExpand} title={updateBadgeTitle || '展开监控面板'} style={{ marginLeft: 0 }}>
          <ChevronDown size={14} />
          {hasUpdateBadge && <span className="cap-btn-dot" />}
        </button>
      </div>
    </div>
  );
}
