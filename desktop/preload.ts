import { contextBridge, ipcRenderer } from 'electron';
import type { ConnectionItem, DailyLedgerRow, DayDetailResp, DisplayOption, MonitorConfig, MonitorSnapshot, ProxyMode, RuleItem, UpdateInfo } from '../shared/types';

export interface DesktopBridge {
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
  probeCodexApiFingerprint: (req: import('../shared/types').FingerprintProbeRequest) => Promise<import('../shared/types').FingerprintProbeResult>;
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
  hideWidget: () => void;
  quitApp: () => void;
}

const bridge: DesktopBridge = {
  getSnapshot: () => ipcRenderer.invoke('monitor:snapshot'),
  onSnapshot: (cb) => {
    const handler = (_e: unknown, snap: MonitorSnapshot) => cb(snap);
    ipcRenderer.on('monitor:snapshot', handler);
    return () => ipcRenderer.removeListener('monitor:snapshot', handler);
  },
  syncNow: () => ipcRenderer.invoke('monitor:sync'),
  updateConfig: (patch) => ipcRenderer.invoke('monitor:config', patch),
  selectNode: (node) => ipcRenderer.invoke('monitor:select-node', node),
  toggleProxy: (enabled) => ipcRenderer.invoke('monitor:toggle-proxy', enabled),
  setProxyMode: (mode) => ipcRenderer.invoke('monitor:set-mode', mode),
  testDelays: () => ipcRenderer.invoke('monitor:test-delays'),
  smartSelect: (retest = true) => ipcRenderer.invoke('monitor:smart-select', retest),
  probePurity: (force = true) => ipcRenderer.invoke('monitor:probe-purity', force),
  pingCurrent: () => ipcRenderer.invoke('monitor:ping-current'),
  updateNodes: () => ipcRenderer.invoke('monitor:update-nodes'),
  getHistory: (days = 90) => ipcRenderer.invoke('monitor:history', days),
  getDayDetail: (date) => ipcRenderer.invoke('monitor:day-detail', date),
  getConnections: () => ipcRenderer.invoke('monitor:connections'),
  closeConn: (id, all) => ipcRenderer.invoke('monitor:close-conn', { id, all }),
  getRules: () => ipcRenderer.invoke('monitor:rules'),
  setCoreOption: (patch) => ipcRenderer.invoke('monitor:core-option', patch),
  flushDns: () => ipcRenderer.invoke('monitor:flush-dns'),
  restartCore: () => ipcRenderer.invoke('monitor:restart-core'),
  switchProfile: (uid) => ipcRenderer.invoke('monitor:switch-profile', uid),
  importProfile: (name, url) => ipcRenderer.invoke('monitor:import-profile', { name, url }),
  refreshAiQuota: () => ipcRenderer.invoke('quota:refresh'),
  updateQuotaAccountMeta: (email, patch) => ipcRenderer.invoke('quota:account-meta', { email, patch }),
  removeQuotaAccount: (email) => ipcRenderer.invoke('quota:remove', email),
  bindManualQuotaCred: (email, rawJson) => ipcRenderer.invoke('quota:bind-manual', { email, rawJson }),
  unbindManualQuotaCred: (email) => ipcRenderer.invoke('quota:unbind-manual', email),
  manualRefreshQuotaAccount: (email) => ipcRenderer.invoke('quota:manual-refresh', email),
  bindCodexApiKey: (apiKey, providerKey) => ipcRenderer.invoke('quota:bind-codex-api', apiKey, providerKey),
  unbindCodexApiKey: (providerKey) => ipcRenderer.invoke('quota:unbind-codex-api', providerKey),
  probeCodexApiFingerprint: (req) => ipcRenderer.invoke('quota:probe-codex-api-fp', req),
  openRecharge: () => ipcRenderer.invoke('app:open-recharge'),
  openExternalUrl: (url) => ipcRenderer.invoke('app:open-url', url),
  getUpdateInfo: () => ipcRenderer.invoke('app:update-info'),
  checkUpdates: () => ipcRenderer.invoke('app:check-updates'),
  onUpdateInfo: (cb) => {
    const h = (_e: unknown, info: UpdateInfo) => cb(info);
    ipcRenderer.on('app:update-info', h);
    return () => ipcRenderer.removeListener('app:update-info', h);
  },
  onOpenChangelog: (cb) => {
    const h = () => cb();
    ipcRenderer.on('app:open-changelog', h);
    return () => ipcRenderer.removeListener('app:open-changelog', h);
  },
  onExpandedChange: (cb) => {
    const h = (_e: unknown, next: boolean) => cb(next);
    ipcRenderer.on('window:expanded', h);
    return () => ipcRenderer.removeListener('window:expanded', h);
  },
  boostStartup: () => ipcRenderer.invoke('app:boost-startup'),
  setExpanded: (expanded) => ipcRenderer.invoke('window:set-expanded', expanded),
  setIgnoreMouse: (ignore) => ipcRenderer.send('window:set-ignore-mouse', ignore),
  startDrag: (dx, dy) => ipcRenderer.send('window:move-by', dx, dy),
  dragBegin: () => ipcRenderer.send('window:drag-begin'),
  dragMove: () => ipcRenderer.send('window:drag-move'),
  dragEnd: () => ipcRenderer.send('window:drag-end'),
  listDisplays: () => ipcRenderer.invoke('app:list-displays'),
  moveToDisplay: (displayId) => ipcRenderer.invoke('window:move-to-display', displayId),
  resizeEdge: (edge, dx, dy) => ipcRenderer.send('window:resize-edge', edge, dx, dy),
  resizeCapsule: (edge, dx, dy) => ipcRenderer.send('window:resize-capsule', edge, dx, dy),
  reportCapsuleWidth: (baseW) => ipcRenderer.send('window:capsule-width', baseW),
  onCapsuleScale: (cb) => {
    const h = (_e: unknown, s: number) => cb(s);
    ipcRenderer.on('capsule:scale', h);
    return () => ipcRenderer.removeListener('capsule:scale', h);
  },
  hideWidget: () => ipcRenderer.send('window:hide'),
  quitApp: () => ipcRenderer.send('app:quit')
};

contextBridge.exposeInMainWorld('vpnBridge', bridge);
