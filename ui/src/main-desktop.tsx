import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { APP_VERSION, createDefaultUpdateInfo } from '@shared/changelog';
import type { ConnectionItem, DailyLedgerRow, DayDetailResp, DisplayOption, MonitorConfig, MonitorSnapshot, ProxyMode, RuleItem, UpdateInfo } from '@shared/types';
import { Capsule } from './components/Capsule';
import { Dashboard } from './components/Dashboard';
import './styles.css';

declare global {
  interface Window {
    vpnBridge?: {
      getSnapshot: () => Promise<MonitorSnapshot>;
      onSnapshot: (cb: (snap: MonitorSnapshot) => void) => () => void;
      syncNow: () => Promise<MonitorSnapshot>;
      updateConfig: (patch: Partial<MonitorConfig>) => Promise<MonitorSnapshot>;
      selectNode: (node: string) => Promise<MonitorSnapshot>;
      toggleProxy: (enabled?: boolean) => Promise<MonitorSnapshot>;
      setProxyMode: (mode: ProxyMode) => Promise<MonitorSnapshot>;
      testDelays: () => Promise<MonitorSnapshot>;
      smartSelect: (retest?: boolean) => Promise<MonitorSnapshot>;
      probePurity: (force?: boolean) => Promise<MonitorSnapshot>;
      pingCurrent: () => Promise<MonitorSnapshot>;
      updateNodes: () => Promise<MonitorSnapshot>;
      getHistory: (days?: number) => Promise<DailyLedgerRow[]>;
      getDayDetail: (date: string) => Promise<DayDetailResp>;
      getConnections: () => Promise<ConnectionItem[]>;
      closeConn: (id?: string, all?: boolean) => Promise<void>;
      getRules: () => Promise<RuleItem[]>;
      setCoreOption: (patch: { allowLan?: boolean; ipv6?: boolean }) => Promise<MonitorSnapshot>;
      flushDns: () => Promise<void>;
      restartCore: () => Promise<MonitorSnapshot>;
      switchProfile: (uid: string) => Promise<MonitorSnapshot>;
      importProfile: (name: string, url: string) => Promise<MonitorSnapshot>;
      refreshAiQuota: () => Promise<MonitorSnapshot>;
      updateQuotaAccountMeta: (email: string, patch: { alias?: string; pinned?: boolean; sortOrder?: number }) => Promise<MonitorSnapshot>;
      removeQuotaAccount: (email: string) => Promise<MonitorSnapshot>;
      bindManualQuotaCred: (email: string, rawJson: string) => Promise<MonitorSnapshot>;
      unbindManualQuotaCred: (email: string) => Promise<MonitorSnapshot>;
      manualRefreshQuotaAccount: (email: string) => Promise<MonitorSnapshot>;
      bindCodexApiKey: (apiKey: string, providerKey?: string) => Promise<MonitorSnapshot>;
      unbindCodexApiKey: (providerKey?: string) => Promise<MonitorSnapshot>;
      probeCodexApiFingerprint: (req: import('@shared/types').FingerprintProbeRequest) => Promise<import('@shared/types').FingerprintProbeResult>;
      openRecharge: () => Promise<void>;
      openExternalUrl: (url: string) => Promise<void>;
      getUpdateInfo: () => Promise<UpdateInfo>;
      checkUpdates: () => Promise<UpdateInfo>;
      onUpdateInfo: (cb: (info: UpdateInfo) => void) => () => void;
      onOpenChangelog: (cb: () => void) => () => void;
      onExpandedChange: (cb: (expanded: boolean) => void) => () => void;
      boostStartup: () => Promise<boolean>;
      setExpanded: (expanded: boolean) => Promise<void>;
      setIgnoreMouse: (ignore: boolean) => void;
      startDrag: (dx: number, dy: number) => void;
      dragBegin: () => void;
      dragMove: () => void;
      dragEnd: () => void;
      listDisplays: () => Promise<DisplayOption[]>;
      moveToDisplay: (displayId: number | null) => Promise<void>;
      resizeEdge: (edge: string, dx: number, dy: number) => void;
      resizeCapsule: (edge: string, dx: number, dy: number) => void;
      reportCapsuleWidth: (baseW: number) => void;
      onCapsuleScale: (cb: (scale: number) => void) => () => void;
    };
  }
}

function DesktopApp() {
  const [snap, setSnap] = useState<MonitorSnapshot | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [initialView, setInitialView] = useState<'vpn' | 'quota' | 'api'>('vpn');
  const [liveScale, setLiveScale] = useState<number | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo>(() => createDefaultUpdateInfo());
  const [openChangelogReq, setOpenChangelogReq] = useState(false);
  const autoShownVerRef = useRef<string | null>(null);

  useEffect(() => {
    const bridge = window.vpnBridge;
    if (!bridge) return;
    void bridge.getSnapshot().then(setSnap);
    void bridge.getUpdateInfo?.().then(u => { if (u) setUpdateInfo(u); });
    const offSnap = bridge.onSnapshot(s => { setSnap(s); setLiveScale(null); });
    const offScale = bridge.onCapsuleScale(setLiveScale);
    const offUpd = bridge.onUpdateInfo?.(setUpdateInfo) || (() => {});
    const offLog = bridge.onOpenChangelog?.(() => {
      autoShownVerRef.current = APP_VERSION;
      setExpanded(true);
      setOpenChangelogReq(true);
    }) || (() => {});
    const offExp = bridge.onExpandedChange?.(setExpanded) || (() => {});
    let dragging = false;
    let lastPass: boolean | null = null;
    const syncPass = (pass: boolean) => {
      if (lastPass === pass) return;
      lastPass = pass;
      bridge.setIgnoreMouse(pass);
    };
    const onMove = (e: MouseEvent) => {
      if (dragging) return syncPass(false);
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      syncPass(!el?.closest('.capsule:not(.tucked), .panel, .peek-strip'));
    };
    const onDown = () => { dragging = true; syncPass(false); };
    const onUp = () => { dragging = false; };
    const onLeave = () => { if (!dragging) syncPass(true); };
    window.addEventListener('mousemove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    document.addEventListener('mouseleave', onLeave);
    window.addEventListener('blur', onLeave);
    return () => {
      offSnap(); offScale(); offUpd(); offLog(); offExp();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      document.removeEventListener('mouseleave', onLeave);
      window.removeEventListener('blur', onLeave);
    };
  }, []);

  const theme: 'dark' | 'light' | 'asuka' = snap?.config.theme === 'asuka' ? 'asuka' : snap?.config.theme === 'light' ? 'light' : 'dark';
  const glassStyle = snap?.config.glassStyle === 'frosted' ? 'frosted' : 'liquid';
  const glassOpacity = typeof snap?.config.glassOpacity === 'number' ? snap.config.glassOpacity : 0.74;
  const glintStrength = typeof snap?.config.glintStrength === 'number' ? snap.config.glintStrength : 0.25;
  useEffect(() => {
    const el = document.documentElement;
    el.setAttribute('data-theme', theme);
    el.setAttribute('data-glass', glassStyle);
    el.style.setProperty('--glass-alpha', String(Math.max(0.32, Math.min(1, glassOpacity))));
    el.style.setProperty('--glint-opacity', String(Math.max(0, Math.min(1, glintStrength))));
  }, [theme, glassStyle, glassOpacity, glintStrength]);

  if (!snap) return null;

  const toggleExpand = async (next: boolean) => {
    if (next && snap.config.lastSeenVersion !== APP_VERSION && autoShownVerRef.current !== APP_VERSION) {
      autoShownVerRef.current = APP_VERSION;
      setOpenChangelogReq(true);
    }
    setExpanded(next);
    await window.vpnBridge?.setExpanded(next);
  };

  const hasUnseen = snap.config.lastSeenVersion !== APP_VERSION;
  const hasUpdateBadge = updateInfo.hasUpdate || hasUnseen;
  const updateBadgeTitle = updateInfo.hasUpdate
    ? `发现新版本 v${updateInfo.latestVersion} · 点击展开查看更新公告`
    : hasUnseen
      ? `ClashDock v${APP_VERSION} 已更新 · 点击展开查看更新亮点`
      : '展开监控面板';

  if (!expanded) {
    return (
      <Capsule
        snap={snap}
        theme={theme}
        scale={liveScale ?? snap.config.capsuleScale ?? 1}
        hasUpdateBadge={hasUpdateBadge}
        updateBadgeTitle={updateBadgeTitle}
        onExpand={() => { setInitialView('vpn'); void toggleExpand(true); }}
        onExpandQuota={() => { setInitialView('quota'); void toggleExpand(true); }}
        onExpandApi={() => { setInitialView('api'); void toggleExpand(true); }}
        onSync={() => void window.vpnBridge?.syncNow()}
        onToggleProxy={() => void window.vpnBridge?.toggleProxy()}
        onPingCurrent={() => void window.vpnBridge?.pingCurrent()}
        onDrag={(dx, dy) => window.vpnBridge?.startDrag(dx, dy)}
        onDragBegin={() => window.vpnBridge?.dragBegin()}
        onDragMove={() => window.vpnBridge?.dragMove()}
        onDragEnd={() => window.vpnBridge?.dragEnd()}
        onResizeCapsule={(edge, dx, dy) => window.vpnBridge?.resizeCapsule(edge, dx, dy)}
      />
    );
  }

  return (
    <Dashboard
      snap={snap}
      mode="desktop"
      theme={theme}
      onToggleTheme={() => {
        const next = theme === 'dark' ? 'light' : theme === 'light' ? 'asuka' : 'dark';
        void window.vpnBridge?.updateConfig({ theme: next });
      }}
      onSync={async () => { await window.vpnBridge?.syncNow(); }}
      onUpdateConfig={async (p) => { await window.vpnBridge?.updateConfig(p); }}
      onSelectNode={async (n) => { await window.vpnBridge?.selectNode(n); }}
      onToggleProxy={async () => { await window.vpnBridge?.toggleProxy(); }}
      onSetProxyMode={async (m) => { await window.vpnBridge?.setProxyMode(m); }}
      onTestDelays={async () => { await window.vpnBridge?.testDelays(); }}
      onSmartSelect={async (retest) => { await window.vpnBridge?.smartSelect(retest); }}
      onProbePurity={async (force) => { await window.vpnBridge?.probePurity(force); }}
      onPingCurrent={async () => { await window.vpnBridge?.pingCurrent(); }}
      onUpdateNodes={async () => { await window.vpnBridge?.updateNodes(); }}
      onLoadHistory={async (d) => (await window.vpnBridge?.getHistory(d)) || []}
      onLoadDayDetail={async (dt) => (await window.vpnBridge?.getDayDetail(dt)) || { date: dt, row: null, nodes: [] }}
      onLoadConnections={async () => (await window.vpnBridge?.getConnections()) || []}
      onCloseConn={async (id, all) => { await window.vpnBridge?.closeConn(id, all); }}
      onLoadRules={async () => (await window.vpnBridge?.getRules()) || []}
      onCoreOption={async (p) => { await window.vpnBridge?.setCoreOption(p); }}
      onFlushDns={async () => { await window.vpnBridge?.flushDns(); }}
      onRestartCore={async () => { await window.vpnBridge?.restartCore(); }}
      onSwitchProfile={async (uid) => { await window.vpnBridge?.switchProfile(uid); }}
      onImportProfile={async (name, url) => { await window.vpnBridge?.importProfile(name, url); }}
      initialView={initialView}
      onRefreshQuota={async () => { await window.vpnBridge?.refreshAiQuota(); }}
      onUpdateQuotaAccountMeta={async (email, patch) => { await window.vpnBridge?.updateQuotaAccountMeta(email, patch); }}
      onRemoveQuotaAccount={async (email) => { await window.vpnBridge?.removeQuotaAccount(email); }}
      onBindManualQuotaCred={async (email, rawJson) => { await window.vpnBridge?.bindManualQuotaCred(email, rawJson); }}
      onUnbindManualQuotaCred={async (email) => { await window.vpnBridge?.unbindManualQuotaCred(email); }}
      onManualRefreshQuotaAccount={async (email) => { await window.vpnBridge?.manualRefreshQuotaAccount(email); }}
      onBindCodexApiKey={async (k, pk) => { await window.vpnBridge?.bindCodexApiKey(k, pk); }}
      onUnbindCodexApiKey={async (pk) => { await window.vpnBridge?.unbindCodexApiKey(pk); }}
      onProbeCodexApiFingerprint={async (req) => {
        const res = await window.vpnBridge?.probeCodexApiFingerprint(req);
        if (!res) throw new Error('桌面桥接未就绪');
        return res;
      }}
      onOpenRecharge={() => void window.vpnBridge?.openRecharge()}
      updateInfo={updateInfo}
      openChangelogReq={openChangelogReq}
      onConsumeChangelogReq={() => {
        setOpenChangelogReq(false);
        autoShownVerRef.current = APP_VERSION;
      }}
      onCheckUpdates={async () => {
        const next = await window.vpnBridge?.checkUpdates?.();
        if (next) setUpdateInfo(next);
      }}
      onOpenUrl={(url) => void window.vpnBridge?.openExternalUrl?.(url)}
      onCollapse={() => void toggleExpand(false)}
      onDrag={(dx, dy) => window.vpnBridge?.startDrag(dx, dy)}
      onDragBegin={() => window.vpnBridge?.dragBegin()}
      onDragMove={() => window.vpnBridge?.dragMove()}
      onDragEnd={() => window.vpnBridge?.dragEnd()}
      onResizeEdge={(edge, dx, dy) => window.vpnBridge?.resizeEdge(edge, dx, dy)}
    />
  );
}

createRoot(document.getElementById('root')!).render(<DesktopApp />);
