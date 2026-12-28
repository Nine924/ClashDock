import { app, BrowserWindow, ipcMain, Menu, nativeImage, net, Notification, powerMonitor, screen, shell, Tray } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyTopPriorityAutoStart, launchUacTopPriorityBoost } from '../core/autostart';
import { BillingMeterEngine } from '../core/meter';
import { startLocalApiServer } from '../core/server';
import { LedgerStore } from '../core/store';
import { UpdateService } from '../core/updater';
import { APP_VERSION } from '../shared/changelog';
import { estimateCapsuleBaseW, isQuotaCapsuleProviderVisible, isQuotaProviderVisible } from '../shared/defaults';
import type { DisplayOption, MonitorConfig, MonitorSnapshot } from '../shared/types';

const CAP_BASE_W = 512;
const CAP_BADGE_EXTRA_W = 64;
const CAP_BASE_H = 48;
const CAP_PAD_SIDE = 10;
const CAP_PAD_BOT = 12;
const MIN_CAP_SCALE = 0.55;
const MAX_CAP_SCALE = 1.35;
const PANEL_W = 468;
const PANEL_H = 676;
const MIN_PANEL_W = 396;
const MIN_PANEL_H = 520;
const MAX_PANEL_W = 860;

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let store: LedgerStore;
let engine: BillingMeterEngine;
let updater: UpdateService;
let updateTimer: NodeJS.Timeout | null = null;
let quitStopKernel = false;
let expanded = false;
let liveCapsuleScale: number | null = null;
let liveMeasuredBaseW: number | null = null;
let liveQuotaBadgeCount = 0;
let liveCodexApiVisible = false;
let savePosTimer: NodeJS.Timeout | null = null;
let lastIgnoreMouse: boolean | null = null;
let dragAnchor: { cx: number; cy: number; wx: number; wy: number; w: number; h: number; dispId: number } | null = null;

function assetPath(name: string): string {
  const candidates = [
    path.resolve((process as any).resourcesPath || '', 'assets', name),
    path.resolve(__dirname, '../../assets', name),
    path.resolve(process.cwd(), 'assets', name)
  ];
  return candidates.find(p => p && fs.existsSync(p)) || candidates[0];
}

function countVisibleCapsuleBadges(cfg: MonitorConfig, snap?: MonitorSnapshot): number {
  const apps = snap?.aiQuota?.detectedApps || [];
  return Math.min(2, apps.filter(p => isQuotaCapsuleProviderVisible(cfg, p)).length);
}

function capsuleBaseW(cfg: MonitorConfig): number {
  return liveMeasuredBaseW ?? estimateCapsuleBaseW(cfg, liveQuotaBadgeCount, liveCodexApiVisible);
}

function capsuleWindowSize(cfg: MonitorConfig) {
  const scale = Math.max(MIN_CAP_SCALE, Math.min(MAX_CAP_SCALE, Number(cfg.capsuleScale) || 1));
  const padTop = cfg.autoHideTop ? 0 : cfg.dynamicIsland ? 4 : 6;
  return {
    w: Math.round(capsuleBaseW(cfg) * scale) + CAP_PAD_SIDE * 2,
    h: Math.round(CAP_BASE_H * scale) + padTop + CAP_PAD_BOT
  };
}

function listDisplayOptions(): DisplayOption[] {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    primary: d.id === primaryId,
    width: d.bounds.width,
    height: d.bounds.height,
    label: `显示器 ${i + 1}${d.id === primaryId ? ' · 主屏' : ' · 副屏'} (${d.bounds.width}×${d.bounds.height})`
  }));
}

function findDisplayById(id?: number | null) {
  if (typeof id !== 'number') return null;
  return screen.getAllDisplays().find(d => d.id === id) || null;
}

function clampToDisplay(disp: Electron.Display, x: number, y: number, w: number, h: number, isExp = expanded, autoHide = false) {
  const wa = disp.workArea;
  const minY = isExp ? wa.y - 10 : autoHide ? wa.y : wa.y - 4;
  return {
    x: Math.max(wa.x - 8, Math.min(wa.x + wa.width - w + 8, Math.round(x))),
    y: autoHide && !isExp ? wa.y : Math.max(minY, Math.min(wa.y + wa.height - h + 8, Math.round(y)))
  };
}

function clampToWorkArea(x: number, y: number, w: number, h: number, isExp = expanded, autoHide = false) {
  const disp = screen.getDisplayNearestPoint({ x: Math.round(x + w / 2), y: Math.round(y + h / 2) });
  return clampToDisplay(disp, x, y, w, h, isExp, autoHide);
}

function clampAcrossDisplays(x: number, y: number, w: number, h: number, cursorPt: Electron.Point) {
  const all = screen.getAllDisplays();
  const curDisp = screen.getDisplayNearestPoint(cursorPt);
  const minX = Math.min(...all.map(d => d.workArea.x)) - 8;
  const maxX = Math.max(...all.map(d => d.workArea.x + d.workArea.width)) - w + 8;
  const wa = curDisp.workArea;
  return {
    x: Math.max(minX, Math.min(maxX, Math.round(x))),
    y: Math.max(wa.y - 6, Math.min(wa.y + wa.height - h + 8, Math.round(y)))
  };
}

function isPointOnAnyDisplay(x: number, y: number, w: number, h: number): boolean {
  const cx = x + w / 2, cy = y + h / 2;
  return screen.getAllDisplays().some(d => {
    const wa = d.workArea;
    return cx >= wa.x - 40 && cx <= wa.x + wa.width + 40 && cy >= wa.y - 40 && cy <= wa.y + wa.height + 40;
  });
}

function targetBounds(cfg: MonitorConfig, isExp: boolean, refX?: number, refY?: number, forceDisplayId?: number | null) {
  const cap = capsuleWindowSize(cfg);
  const w = isExp ? Math.max(MIN_PANEL_W, Math.min(MAX_PANEL_W, cfg.panelSize?.w ?? PANEL_W)) : cap.w;
  const h = isExp ? Math.max(MIN_PANEL_H, cfg.panelSize?.h ?? PANEL_H) : cap.h;
  const autoHide = Boolean(cfg.autoHideTop);
  const prefDisp = findDisplayById(forceDisplayId ?? cfg.preferredDisplayId);
  if (cfg.dynamicIsland) {
    const disp = forceDisplayId !== undefined && prefDisp
      ? prefDisp
      : refX !== undefined && refY !== undefined
        ? screen.getDisplayNearestPoint({ x: Math.round(refX + w / 2), y: Math.round(refY + 40) })
        : (prefDisp || screen.getPrimaryDisplay());
    const wa = disp.workArea;
    return { x: Math.round(wa.x + (wa.width - w) / 2), y: isExp ? wa.y - 10 : wa.y, width: w, height: h };
  }
  const saved = forceDisplayId === undefined && cfg.widgetPos && isPointOnAnyDisplay(cfg.widgetPos.x, cfg.widgetPos.y, w, h) ? cfg.widgetPos : null;
  const disp = forceDisplayId !== undefined && prefDisp
    ? prefDisp
    : refX !== undefined && refY !== undefined
      ? screen.getDisplayNearestPoint({ x: Math.round(refX + w / 2), y: Math.round(refY + h / 2) })
      : saved
        ? screen.getDisplayNearestPoint({ x: Math.round(saved.x + w / 2), y: Math.round(saved.y + h / 2) })
        : (prefDisp || screen.getPrimaryDisplay());
  const wa = disp.workArea;
  const baseX = forceDisplayId !== undefined ? (wa.x + wa.width - w - 12) : (refX ?? saved?.x ?? (wa.x + wa.width - w - 12));
  const baseY = forceDisplayId !== undefined ? wa.y : (refY ?? saved?.y ?? wa.y);
  const pos = clampToDisplay(disp, baseX, baseY, w, h, isExp, autoHide);
  return { x: pos.x, y: pos.y, width: w, height: h };
}

function setWindowIgnoreMouse(ignore: boolean) {
  if (!win || win.isDestroyed()) return;
  const cfg = engine?.getConfig();
  const effective = Boolean(cfg?.clickThrough && !expanded) ? true : ignore;
  if (lastIgnoreMouse === effective) return;
  lastIgnoreMouse = effective;
  if (effective) win.setIgnoreMouseEvents(true, { forward: true });
  else win.setIgnoreMouseEvents(false);
}

function shouldBeOnTop(cfg: MonitorConfig): boolean {
  return expanded ? Boolean(cfg.panelAlwaysOnTop) : (cfg.capsuleAlwaysOnTop ?? true);
}

function moveWindowToDisplay(displayId: number | null) {
  engine.updateConfig({ preferredDisplayId: displayId });
  if (win && !win.isDestroyed()) {
    const cfg = engine.getConfig();
    const b = targetBounds(cfg, expanded, undefined, undefined, displayId);
    win.setBounds(b, false);
    if (!cfg.dynamicIsland) engine.updateConfig({ widgetPos: { x: b.x, y: b.y } });
  }
  refreshTrayMenu();
}

function applyWindowFlags(cfg: MonitorConfig) {
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(shouldBeOnTop(cfg), 'floating');
  lastIgnoreMouse = null;
  setWindowIgnoreMouse(Boolean(cfg.clickThrough && !expanded) || !expanded);
}

function setExpandedState(next: boolean, notifyRenderer = false) {
  if (!win || win.isDestroyed()) return;
  expanded = next;
  const cfg = engine.getConfig();
  const [cx, cy] = win.getPosition();
  win.setBounds(targetBounds(cfg, expanded, cx, cy), false);
  applyWindowFlags(cfg);
  if (notifyRenderer) win.webContents.send('window:expanded', expanded);
}

function openChangelogPanel() {
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.show();
  setExpandedState(true, true);
  win.webContents.send('app:open-changelog');
}

function openSafeExternalUrl(raw: string) {
  const url = String(raw || '').trim();
  const apiSite = engine?.getSnapshot(true)?.aiQuota?.codexApi?.siteUrl || '';
  if (/^https:\/\/(github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)\//i.test(url) || (apiSite && url.startsWith(apiSite) && /^https?:\/\//i.test(url))) {
    void shell.openExternal(url);
  }
}

function createWindow() {
  const cfg = engine.getConfig();
  const init = targetBounds(cfg, false);

  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    x: init.x,
    y: init.y,
    width: init.width,
    height: init.height,
    type: 'toolbar',
    title: '',
    show: false,
    frame: false,
    thickFrame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    autoHideMenuBar: true,
    alwaysOnTop: cfg.capsuleAlwaysOnTop ?? true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    hasShadow: false,
    icon: assetPath('icon.png'),
    webPreferences: {
      preload: path.resolve(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.setMenu(null);
  win.once('ready-to-show', () => {
    if (!win || win.isDestroyed()) return;
    setWindowIgnoreMouse(true);
    win.showInactive();
  });
  win.loadFile(path.resolve(__dirname, '../ui/index.html'));
}

function refreshTrayMenu() {
  if (!tray) return;
  const cfg = engine.getConfig();
  const menu = Menu.buildFromTemplate([
    { label: win?.isVisible() ? '隐藏悬浮挂件' : '显示悬浮挂件', click: () => (win?.isVisible() ? win.hide() : win?.show()) },
    { label: expanded ? '折叠为小胶囊' : '展开详情面板', click: () => { win?.show(); setExpandedState(!expanded, true); } },
    {
      label: updater?.getInfo().hasUpdate ? `发现新版本 v${updater.getInfo().latestVersion}！查看更新公告` : `更新公告与检查更新 (v${APP_VERSION})`,
      click: () => openChangelogPanel()
    },
    { type: 'separator' },
    { label: '灵动岛模式（顶栏居中）', type: 'checkbox', checked: Boolean(cfg.dynamicIsland), click: () => {
      const next = !cfg.dynamicIsland;
      engine.updateConfig({ dynamicIsland: next });
      if (win && !win.isDestroyed()) {
        const [cx, cy] = win.getPosition();
        win.setBounds(targetBounds(engine.getConfig(), expanded, cx, cy), false);
      }
      refreshTrayMenu();
    }},
    { label: '贴顶自动收起（悬停顶边弹出）', type: 'checkbox', checked: Boolean(cfg.autoHideTop), click: () => {
      engine.updateConfig({ autoHideTop: !cfg.autoHideTop });
      if (win && !win.isDestroyed()) {
        const [cx, cy] = win.getPosition();
        win.setBounds(targetBounds(engine.getConfig(), expanded, cx, cy), false);
      }
      refreshTrayMenu();
    }},
    {
      label: '所在屏幕',
      submenu: [
        { label: '自动跟随当前屏', type: 'radio', checked: cfg.preferredDisplayId == null, click: () => moveWindowToDisplay(null) },
        ...listDisplayOptions().map(d => ({
          label: d.label,
          type: 'radio' as const,
          checked: cfg.preferredDisplayId === d.id,
          click: () => moveWindowToDisplay(d.id)
        }))
      ]
    },
    { label: '缩小时始终置顶（小胶囊）', type: 'checkbox', checked: cfg.capsuleAlwaysOnTop ?? true, click: () => {
      engine.updateConfig({ capsuleAlwaysOnTop: !(cfg.capsuleAlwaysOnTop ?? true) });
      applyWindowFlags(engine.getConfig());
      refreshTrayMenu();
    }},
    { label: '放大后始终置顶（详情面板）', type: 'checkbox', checked: Boolean(cfg.panelAlwaysOnTop), click: () => {
      engine.updateConfig({ panelAlwaysOnTop: !cfg.panelAlwaysOnTop });
      applyWindowFlags(engine.getConfig());
      refreshTrayMenu();
    }},
    { label: '锁定穿透防误触', type: 'checkbox', checked: cfg.clickThrough, click: () => {
      engine.updateConfig({ clickThrough: !cfg.clickThrough });
      applyWindowFlags(engine.getConfig());
      refreshTrayMenu();
    }},
    { type: 'separator' },
    { label: '系统代理开关（梯子总控）', type: 'checkbox', checked: engine.getSnapshot(true).systemProxyEnabled, click: () => void engine.toggleSystemProxy().then(() => refreshTrayMenu()) },
    { label: '按策略智能优选节点', click: () => void engine.smartSelectNode({ retest: true }) },
    { label: '立即同步余额', click: () => void engine.syncOfficial() },
    { label: '更新订阅并重载节点', click: () => void engine.updateNodesFromSubscription() },
    { label: '快速充值（打开机场官网）', click: () => openRechargePage() },
    { label: '开机优先自动启动', type: 'checkbox', checked: cfg.autoStart, click: () => {
      const next = !cfg.autoStart;
      engine.updateConfig({ autoStart: next });
      applyTopPriorityAutoStart(next);
      refreshTrayMenu();
    }},
    { label: '启动后自动开启梯子', type: 'checkbox', checked: cfg.autoEnableProxyOnStart ?? true, click: () => {
      engine.updateConfig({ autoEnableProxyOnStart: !(cfg.autoEnableProxyOnStart ?? true) });
      refreshTrayMenu();
    }},
    { label: '提升至全系统最优先启动 (管理员)', click: () => launchUacTopPriorityBoost() },
    { type: 'separator' },
    { label: '仅退出界面（保持梯子运行）', click: () => { quitStopKernel = false; app.quit(); } },
    { label: '退出 ClashDock（关闭梯子）', click: () => { quitStopKernel = true; app.quit(); } }
  ]);
  tray.setContextMenu(menu);
}

function openRechargePage() {
  const raw = (engine?.getConfig().rechargeUrl || '').trim();
  if (!raw) {
    if (win && !win.isDestroyed()) { win.show(); setExpandedState(true, true); }
    return;
  }
  const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

function createTray() {
  const icon = nativeImage.createFromPath(assetPath('icon.png')).resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip('ClashDock');
  tray.on('click', () => {
    if (!win) return;
    if (win.isVisible()) { win.focus(); } else { win.show(); }
  });
  refreshTrayMenu();
}

const IS_PREVIEW = process.env.CLASH_PREVIEW === '1';
const IS_AUTOSTART = process.argv.includes('--autostart');
process.on('uncaughtException', () => { /* keep resident core alive */ });
process.on('unhandledRejection', () => { /* keep resident core alive */ });
if (IS_PREVIEW) {
  app.setPath('userData', path.join(os.tmpdir(), 'clashdock-preview-electron'));
}
if (!IS_PREVIEW && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
  app.whenReady().then(async () => {
    try { os.setPriority(process.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch { /* ignore */ }
    store = new LedgerStore();
    await store.init();
    engine = new BillingMeterEngine(store, { manageKernel: !IS_PREVIEW });
    updater = new UpdateService((u, i) => net.fetch(u, i as any) as unknown as Promise<Response>);
    if (!IS_PREVIEW) startLocalApiServer(engine);
    engine.start();
    liveQuotaBadgeCount = countVisibleCapsuleBadges(engine.getConfig(), engine.getSnapshot(true));

    createWindow();
    updater.onUpdate(info => {
      if (win && !win.isDestroyed()) win.webContents.send('app:update-info', info);
      refreshTrayMenu();
    });
    if (win && !IS_PREVIEW && !IS_AUTOSTART && engine.getConfig().lastSeenVersion !== APP_VERSION) {
      win.webContents.once('did-finish-load', () => {
        setTimeout(() => {
          if (engine.getConfig().lastSeenVersion !== APP_VERSION) openChangelogPanel();
        }, 700);
      });
    }
    if (!IS_PREVIEW) {
      setTimeout(() => void updater.check(false), 18_000);
      updateTimer = setInterval(() => void updater.check(false), 6 * 3600_000);
    }
    if (IS_PREVIEW && win) {
      const [px, py] = win.getPosition();
      win.setPosition(px, py + 68);
    }
    createTray();
    if (!IS_PREVIEW) applyTopPriorityAutoStart(Boolean(engine.getConfig().autoStart));
    powerMonitor.on('resume', () => engine?.onSystemResume());
    const keepWindowOnScreen = () => {
      if (!win || win.isDestroyed()) return;
      const cfg = engine.getConfig();
      const [cx, cy] = win.getPosition();
      win.setBounds(targetBounds(cfg, expanded, cx, cy), false);
    };
    screen.on('display-metrics-changed', () => { keepWindowOnScreen(); refreshTrayMenu(); });
    screen.on('display-removed', () => { keepWindowOnScreen(); refreshTrayMenu(); });
    screen.on('display-added', () => { keepWindowOnScreen(); refreshTrayMenu(); });

    engine.onSnapshot(snap => {
      const nextBadges = countVisibleCapsuleBadges(engine.getConfig(), snap);
      const nextApiVis = Boolean(snap.aiQuota?.codexApi?.configured && engine.getConfig().codexApiVisible);
      if (nextBadges !== liveQuotaBadgeCount || nextApiVis !== liveCodexApiVisible) {
        liveQuotaBadgeCount = nextBadges;
        liveCodexApiVisible = nextApiVis;
        liveMeasuredBaseW = null;
        if (!expanded && win && !win.isDestroyed()) {
          const [cx, cy] = win.getPosition();
          win.setBounds(targetBounds(engine.getConfig(), false, cx, cy), false);
        }
      }
      if (win && !win.isDestroyed()) win.webContents.send('monitor:snapshot', snap);
      if (tray) {
        const bal = snap.estimatedBalanceCny !== null ? `¥${snap.estimatedBalanceCny.toFixed(2)}` : '--';
        const apps = (snap.aiQuota?.detectedApps || []).filter(p => isQuotaProviderVisible(engine.getConfig(), p));
        const aiParts = apps.map(prov => {
          const list = (snap.aiQuota?.accounts || []).filter(a => a.provider === prov);
          const act = list.find(a => a.isActive) || list[0];
          const pct = act?.primaryBottleneckPct ?? act?.geminiBottleneckPct ?? null;
          if (pct === null) return '';
          const tag = prov === 'codex' ? 'GPT' : 'AGY';
          const lbl = act?.primaryBottleneckLabel || '';
          return `${tag}${lbl} ${Math.round(pct)}%`;
        }).filter(Boolean);
        const aiStr = aiParts.length ? ` · ${aiParts.join(' / ')}` : '';
        tray.setToolTip(`余额 ${bal}${aiStr} · 今日 ¥${snap.todayCostCny.toFixed(3)} · ${snap.currentNode || '等待连接'}`);
      }
    });
    engine.onAlert(alert => {
      if (engine.getConfig().notificationsEnabled && Notification.isSupported()) {
        const n = new Notification({ title: alert.title, body: alert.message, icon: assetPath('icon.png') });
        if (alert.id.startsWith('low-bal')) n.on('click', () => openRechargePage());
        n.show();
      }
    });

    ipcMain.handle('monitor:snapshot', () => engine.getSnapshot(true));
    ipcMain.handle('monitor:sync', () => engine.syncOfficial());
    ipcMain.handle('monitor:config', (_e, patch: Partial<MonitorConfig>) => {
      const snap = engine.updateConfig(patch);
      if (typeof patch.autoStart === 'boolean') applyTopPriorityAutoStart(patch.autoStart);
      if (patch.alwaysOnTop !== undefined || patch.capsuleAlwaysOnTop !== undefined || patch.panelAlwaysOnTop !== undefined || patch.pinToDesktop !== undefined || patch.clickThrough !== undefined) {
        applyWindowFlags(engine.getConfig());
        refreshTrayMenu();
      }
      if (patch.dynamicIsland !== undefined || patch.autoHideTop !== undefined || patch.preferredDisplayId !== undefined || patch.capsuleScale !== undefined || patch.capsuleItems !== undefined || patch.codexApiVisible !== undefined || patch.theme !== undefined || patch.showCapsuleQuotaBadge !== undefined || patch.quotaVisibleProviders !== undefined || patch.quotaCapsuleProviders !== undefined) {
        if (typeof patch.capsuleScale === 'number') liveCapsuleScale = patch.capsuleScale;
        if (patch.capsuleItems !== undefined || patch.codexApiVisible !== undefined || patch.theme !== undefined || patch.showCapsuleQuotaBadge !== undefined || patch.quotaVisibleProviders !== undefined || patch.quotaCapsuleProviders !== undefined) {
          liveMeasuredBaseW = null;
        }
        liveQuotaBadgeCount = countVisibleCapsuleBadges(engine.getConfig(), snap);
        liveCodexApiVisible = Boolean(snap.aiQuota?.codexApi?.configured && engine.getConfig().codexApiVisible);
        if (win && !win.isDestroyed()) {
          const [cx, cy] = win.getPosition();
          const forceDisp = patch.preferredDisplayId !== undefined ? patch.preferredDisplayId : undefined;
          win.setBounds(targetBounds(engine.getConfig(), expanded, forceDisp !== undefined ? undefined : cx, forceDisp !== undefined ? undefined : cy, forceDisp), false);
        }
        refreshTrayMenu();
      }
      return snap;
    });
    ipcMain.handle('monitor:select-node', (_e, node: string) => engine.selectNode(node));
    ipcMain.handle('monitor:toggle-proxy', async (_e, enabled?: boolean) => { const s = await engine.toggleSystemProxy(enabled); refreshTrayMenu(); return s; });
    ipcMain.handle('monitor:set-mode', (_e, mode) => engine.setProxyMode(mode));
    ipcMain.handle('monitor:test-delays', () => engine.testNodeDelays());
    ipcMain.handle('monitor:smart-select', (_e, retest?: boolean) => engine.smartSelectNode({ retest: retest !== false }));
    ipcMain.handle('monitor:probe-purity', (_e, force?: boolean) => engine.probeRegionPurity(force !== false));
    ipcMain.handle('monitor:ping-current', () => engine.pingCurrentNode(true));
    ipcMain.handle('monitor:update-nodes', () => engine.updateNodesFromSubscription());
    ipcMain.handle('monitor:history', (_e, days: number) => engine.getHistory(days));
    ipcMain.handle('monitor:day-detail', (_e, date: string) => engine.getDayDetail(date));
    ipcMain.handle('monitor:connections', () => engine.getConnectionsList());
    ipcMain.handle('monitor:close-conn', (_e, p: { id?: string; all?: boolean }) =>
      p?.all ? engine.closeAllConnections() : p?.id ? engine.closeConnection(p.id) : undefined
    );
    ipcMain.handle('monitor:rules', () => engine.getRulesList());
    ipcMain.handle('monitor:core-option', (_e, p) => engine.setCoreOption(p));
    ipcMain.handle('monitor:flush-dns', () => engine.flushDnsCache());
    ipcMain.handle('monitor:restart-core', () => engine.restartCore());
    ipcMain.handle('monitor:switch-profile', (_e, uid: string) => engine.switchProfile(uid));
    ipcMain.handle('monitor:import-profile', (_e, p: { name: string; url: string }) => engine.importProfile(p.name, p.url));
    ipcMain.handle('quota:refresh', () => engine.refreshAiQuota(true));
    ipcMain.handle('quota:account-meta', (_e, p: { email: string; patch: { alias?: string; pinned?: boolean; sortOrder?: number } }) =>
      engine.updateQuotaAccountMeta(p.email, p.patch));
    ipcMain.handle('quota:remove', (_e, email: string) => engine.removeQuotaAccount(email));
    ipcMain.handle('quota:bind-manual', (_e, p: { email: string; rawJson: string }) => engine.bindManualQuotaCred(p.email, p.rawJson));
    ipcMain.handle('quota:unbind-manual', (_e, email: string) => engine.unbindManualQuotaCred(email));
    ipcMain.handle('quota:manual-refresh', (_e, email: string) => engine.manualRefreshQuotaAccount(email));
    ipcMain.handle('quota:bind-codex-api', (_e, apiKey: string, providerKey?: string) => engine.bindCodexApiKey(apiKey, providerKey));
    ipcMain.handle('quota:unbind-codex-api', (_e, providerKey?: string) => engine.unbindCodexApiKey(providerKey));
    ipcMain.handle('quota:probe-codex-api-fp', (_e, req) => engine.probeCodexApiFingerprint(req));
    ipcMain.handle('app:open-recharge', () => openRechargePage());
    ipcMain.handle('app:open-url', (_e, url: string) => openSafeExternalUrl(url));
    ipcMain.handle('app:update-info', () => updater.getInfo());
    ipcMain.handle('app:check-updates', () => updater.check(true));
    ipcMain.handle('app:boost-startup', () => launchUacTopPriorityBoost());
    ipcMain.handle('app:list-displays', () => listDisplayOptions());
    ipcMain.handle('window:move-to-display', (_e, displayId: number | null) => moveWindowToDisplay(displayId));
    ipcMain.handle('window:set-expanded', (_e, next: boolean) => setExpandedState(next));
    ipcMain.on('window:set-ignore-mouse', (_e, ignore: boolean) => setWindowIgnoreMouse(Boolean(ignore)));
    ipcMain.on('window:drag-begin', () => {
      if (!win || win.isDestroyed()) return;
      const pt = screen.getCursorScreenPoint();
      const b = win.getBounds();
      const d = screen.getDisplayNearestPoint(pt);
      dragAnchor = { cx: pt.x, cy: pt.y, wx: b.x, wy: b.y, w: b.width, h: b.height, dispId: d.id };
    });
    ipcMain.on('window:drag-move', () => {
      if (!win || win.isDestroyed() || !dragAnchor) return;
      const cfg = engine.getConfig();
      const pt = screen.getCursorScreenPoint();
      const disp = screen.getDisplayNearestPoint(pt);
      if (cfg.dynamicIsland) {
        if (disp.id !== dragAnchor.dispId) {
          dragAnchor.dispId = disp.id;
          const b = targetBounds(cfg, expanded, undefined, undefined, disp.id);
          win.setBounds(b, false);
        }
        return;
      }
      const rawX = dragAnchor.wx + (pt.x - dragAnchor.cx);
      const rawY = cfg.autoHideTop && !expanded ? disp.workArea.y : dragAnchor.wy + (pt.y - dragAnchor.cy);
      const pos = clampAcrossDisplays(rawX, rawY, dragAnchor.w, dragAnchor.h, pt);
      win.setBounds({ x: pos.x, y: pos.y, width: dragAnchor.w, height: dragAnchor.h }, false);
    });
    ipcMain.on('window:drag-end', () => {
      if (!win || win.isDestroyed() || !dragAnchor) return;
      const cfg = engine.getConfig();
      const pt = screen.getCursorScreenPoint();
      const disp = screen.getDisplayNearestPoint(pt);
      const b = win.getBounds();
      dragAnchor = null;
      if (cfg.dynamicIsland) {
        const nb = targetBounds(cfg, expanded, undefined, undefined, disp.id);
        win.setBounds(nb, false);
        engine.updateConfig({ preferredDisplayId: disp.id });
        refreshTrayMenu();
        return;
      }
      const pos = clampToDisplay(disp, b.x, b.y, b.width, b.height, expanded, Boolean(cfg.autoHideTop));
      win.setBounds({ x: pos.x, y: pos.y, width: b.width, height: b.height }, false);
      engine.updateConfig({ widgetPos: pos, preferredDisplayId: disp.id });
      refreshTrayMenu();
    });
    ipcMain.on('window:move-by', (_e, dx: number, dy: number) => {
      if (!win || win.isDestroyed() || engine.getConfig().dynamicIsland) return;
      const b = win.getBounds();
      const pt = screen.getCursorScreenPoint();
      const pos = clampAcrossDisplays(b.x + dx, b.y + dy, b.width, b.height, pt);
      win.setBounds({ x: pos.x, y: pos.y, width: b.width, height: b.height }, false);
      if (savePosTimer) clearTimeout(savePosTimer);
      savePosTimer = setTimeout(() => {
        const d = screen.getDisplayNearestPoint({ x: pos.x + Math.round(b.width / 2), y: pos.y + Math.round(b.height / 2) });
        engine.updateConfig({ widgetPos: pos, preferredDisplayId: d.id });
      }, 350);
    });
    ipcMain.on('window:capsule-width', (_e, rawW: number) => {
      if (!win || win.isDestroyed() || expanded || dragAnchor) return;
      const w = Math.max(76, Math.min(860, Math.round(Number(rawW) || 0)));
      if (!w || (liveMeasuredBaseW !== null && Math.abs(liveMeasuredBaseW - w) < 2)) return;
      liveMeasuredBaseW = w;
      const cfg = engine.getConfig();
      const [cx, cy] = win.getPosition();
      win.setBounds(targetBounds(cfg, false, cx, cy), false);
    });
    ipcMain.on('window:resize-capsule', (_e, edge: string, dx: number, dy: number) => {
      if (!win || win.isDestroyed() || expanded) return;
      const cfg = engine.getConfig();
      const cur = liveCapsuleScale ?? Math.max(MIN_CAP_SCALE, Math.min(MAX_CAP_SCALE, Number(cfg.capsuleScale) || 1));
      const mul = cfg.dynamicIsland ? 2 : 1;
      const baseW = capsuleBaseW(cfg);
      const sx = edge.includes('e') ? (dx * mul) / baseW : edge.includes('w') ? (-dx * mul) / baseW : 0;
      const sy = edge.includes('s') ? dy / CAP_BASE_H : 0;
      const ds = edge.includes('s') && (edge.includes('e') || edge.includes('w'))
        ? (Math.abs(sx) >= Math.abs(sy) ? sx : sy)
        : (sx || sy);
      const nextScale = Math.round(Math.max(MIN_CAP_SCALE, Math.min(MAX_CAP_SCALE, cur + ds)) * 1000) / 1000;
      liveCapsuleScale = nextScale;
      const b = win.getBounds();
      const nextCfg = { ...cfg, capsuleScale: nextScale };
      const sz = capsuleWindowSize(nextCfg);
      const nextBounds = cfg.dynamicIsland
        ? targetBounds(nextCfg, false, b.x, b.y)
        : (() => {
            const nx = edge.includes('w') ? b.x + (b.width - sz.w) : b.x;
            const pos = clampToWorkArea(nx, b.y, sz.w, sz.h, false, Boolean(cfg.autoHideTop));
            return { x: pos.x, y: pos.y, width: sz.w, height: sz.h };
          })();
      win.setBounds(nextBounds, false);
      win.webContents.send('capsule:scale', nextScale);
      if (savePosTimer) clearTimeout(savePosTimer);
      savePosTimer = setTimeout(() => {
        engine.updateConfig(cfg.dynamicIsland
          ? { capsuleScale: nextScale }
          : { capsuleScale: nextScale, widgetPos: { x: nextBounds.x, y: nextBounds.y } });
      }, 260);
    });
    ipcMain.on('window:resize-edge', (_e, edge: string, dx: number, dy: number) => {
      if (!win || win.isDestroyed() || !expanded) return;
      const cfg = engine.getConfig();
      const b = win.getBounds();
      const wa = screen.getDisplayNearestPoint({ x: b.x, y: b.y }).workArea;
      const maxH = wa.height - 12;
      let { x, y, width: w, height: h } = b;
      const wMul = cfg.dynamicIsland ? 2 : 1;
      if (edge.includes('e')) w = Math.max(MIN_PANEL_W, Math.min(MAX_PANEL_W, w + dx * wMul));
      if (edge.includes('s')) h = Math.max(MIN_PANEL_H, Math.min(maxH, h + dy));
      if (edge.includes('w')) {
        const nw = Math.max(MIN_PANEL_W, Math.min(MAX_PANEL_W, w - dx * wMul));
        x += w - nw; w = nw;
      }
      if (edge.includes('n') && !cfg.dynamicIsland) {
        const nh = Math.max(MIN_PANEL_H, Math.min(maxH, h - dy));
        y += h - nh; h = nh;
      }
      const nextBounds = cfg.dynamicIsland
        ? { x: Math.round(wa.x + (wa.width - w) / 2), y: wa.y - 16, width: Math.round(w), height: Math.round(h) }
        : (() => {
            const pos = clampToWorkArea(x, y, w, h, true);
            return { x: pos.x, y: pos.y, width: Math.round(w), height: Math.round(h) };
          })();
      win.setBounds(nextBounds, false);
      if (savePosTimer) clearTimeout(savePosTimer);
      savePosTimer = setTimeout(() => engine.updateConfig(cfg.dynamicIsland
        ? { panelSize: { w: nextBounds.width, h: nextBounds.height } }
        : { widgetPos: { x: nextBounds.x, y: nextBounds.y }, panelSize: { w: nextBounds.width, h: nextBounds.height } }), 300);
    });
    ipcMain.on('window:hide', () => win?.hide());
    ipcMain.on('app:quit', (_e, stopKernel?: boolean) => { quitStopKernel = Boolean(stopKernel); app.quit(); });
  });
  app.on('before-quit', () => { if (updateTimer) clearInterval(updateTimer); engine?.stop({ stopKernel: quitStopKernel }); store?.close(); });
}
