import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeConfig } from '../shared/defaults';
import { isNodeDead, parseNodeRegion, pickBestNodeWithStatus } from '../shared/region';
import type { AiQuotaSnapshot, AlertItem, ConnectionItem, CoreMode, DayDetailResp, MonitorConfig, MonitorSnapshot, NodePriceInfo, ProfileSummary, ProxyMode, RuleItem } from '../shared/types';
import { AiQuotaEngine } from './quota/engine';
import { logDiag } from './diag-log';
import { ManagedKernel } from './kernel';
import { discoverMihomoEndpoint, mihomoApi, MihomoEndpoint } from './mihomo';
import { ClashProfileMeta, isInfoNode, parseBalanceFromNames, parseNodePrice, readClashProfileMeta } from './parser';
import { fetchIpNetCoffeePurity, IpPurityRecord, probeExitIpViaProxy, UsedIpEntry } from './purity';
import { LedgerStore, todayKey } from './store';
import { applySubscriptionToClash, checkDirectInternetOnline, fetchOfficialSubscription, OfficialSyncResult, readLocalProfileCache } from './sync';
import { disableSystemProxySync, readSystemProxyState, setSystemProxyEnabled } from './sysproxy';
import { listRemoteProfiles, switchOrImportProfile, syncClashConfigField, syncSelectedNodeToProfiles, syncVergeSysProxy } from './verge-sync';

function detectHostBeautifierPlugin(): string | null {
  try {
    const pDir = path.join(os.homedir(), '.gemini', 'config', 'plugins');
    if (!fs.existsSync(pDir)) return null;
    const dirs = fs.readdirSync(pDir);
    const hit = dirs.find(d => /obsidian-prism|theme|beautif|glass|prism/i.test(d) && d !== 'vpn-billing-monitor');
    return hit || null;
  } catch { return null; }
}

const GB = 1024 ** 3;
const DIRECT_SET = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS']);

export class BillingMeterEngine {
  private readonly store: LedgerStore;
  private readonly manageKernel: boolean;
  private readonly hostThemePlugin = detectHostBeautifierPlugin();
  private readonly kernel = new ManagedKernel();
  private lastKernelTry = 0;
  private startupAutoProxyPending = false;
  private startupAutoSelectPending = false;
  private recoveringTimeout = false;
  private lastAutoSubUpdate = 0;
  private purityInFlight: Promise<MonitorSnapshot> | null = null;
  private smartSelectInFlight: Promise<MonitorSnapshot> | null = null;
  private subInFlight: Promise<OfficialSyncResult> | null = null;
  private subLastFetchRes: OfficialSyncResult | null = null;
  private subLastFetchAt = 0;
  private subBackoffUntil = 0;
  private subBackoffHits = 0;
  private config: MonitorConfig;
  private meta: ClashProfileMeta | null = null;
  private endpoint: MihomoEndpoint | null = null;
  private connMap = new Map<string, { up: number; down: number }>();
  private latestConnections: ConnectionItem[] = [];
  private connSeeded = false;
  private tickTimer: NodeJS.Timeout | null = null;
  private syncTimer: NodeJS.Timeout | null = null;
  private syncRetryTimer: NodeJS.Timeout | null = null;
  private lastTickAt = Date.now();
  private resumeCooldownUntil = 0;
  private consecutiveBgSyncFails = 0;
  private tickCount = 0;
  private tickInFlight = false;
  private wasSysProxyEnabled = false;
  private profilesCache: { at: number; currentUid: string; profiles: ProfileSummary[] } | null = null;

  private connected = false;
  private clashVersion = '';
  private systemProxyEnabled = true;
  private proxyMode: ProxyMode = 'rule';
  private allowLan = false;
  private ipv6 = true;
  private mixedPort = 7897;
  private testingDelays = false;
  private updatingNodes = false;
  private probingPurity = false;
  private pingingCurrent = false;
  private lastPingNode = '';
  private consecutivePingFails = 0;
  private nodeDelays = new Map<string, number>();
  private purityCache: Record<string, IpPurityRecord> = {};
  private nodeIpMap: Record<string, { ip: string; checkedAt: number }> = {};
  private usedIpHistory: Record<string, UsedIpEntry> = {};
  private profileName = 'Clash Verge';
  private accountStatus = '';
  private officialBalanceCny: number | null = null;
  private lastMihomoBalanceCny: number | null = null;
  private offlineDeadProxyTicks = 0;
  private sinceSyncDeductedCny = 0;
  private officialSyncedAt: number | null = null;
  private syncing = false;
  private lastSyncError: string | null = null;
  private subUpload = 0;
  private subDownload = 0;
  private subTotal = 0;
  private subExpire: number | null = null;

  private currentGroup = '';
  private currentNode = '';
  private lastGlobalNode = '';
  private proxyNames: string[] = [];
  private proxyDownBps = 0;
  private proxyUpBps = 0;
  private directDownBps = 0;
  private directUpBps = 0;
  private activeProxyConns = 0;
  private speedHistory: number[] = Array(36).fill(0);
  private alerts: AlertItem[] = [];
  private alertCooldown = new Map<string, number>();
  private lastAlertedHighNode = '';

  private snapListeners = new Set<(s: MonitorSnapshot) => void>();
  private alertListeners = new Set<(a: AlertItem) => void>();
  private quotaEngine: AiQuotaEngine;

  constructor(store: LedgerStore, opts?: { manageKernel?: boolean }) {
    this.store = store;
    this.manageKernel = Boolean(opts?.manageKernel);
    this.config = store.loadConfig();
    this.quotaEngine = new AiQuotaEngine(store, {
      getConfig: () => this.config,
      getProxyPort: () => (this.connected && this.systemProxyEnabled ? this.mixedPort : undefined),
      onAlert: (a) => { for (const fn of this.alertListeners) fn(a); },
      onChanged: () => this.emit()
    });
    this.purityCache = store.getKv<Record<string, IpPurityRecord>>('ip_purity_cache', {}) || {};
    this.nodeIpMap = store.getKv<Record<string, { ip: string; checkedAt: number }>>('node_ip_map', {}) || {};
    this.usedIpHistory = store.getKv<Record<string, UsedIpEntry>>('used_ip_history', {}) || {};
    const cached = store.getKv<Partial<OfficialSyncResult> | null>('official_state', null);
    if (cached) {
      this.officialBalanceCny = cached.balanceCny ?? null;
      this.accountStatus = cached.accountStatus || '';
      this.officialSyncedAt = cached.syncedAt ?? null;
      this.subUpload = cached.uploadBytes || 0;
      this.subDownload = cached.downloadBytes || 0;
      this.subTotal = cached.totalBytes || 0;
      this.subExpire = cached.expireTs ?? null;
    }
  }

  onSnapshot(fn: (s: MonitorSnapshot) => void) { this.snapListeners.add(fn); return () => this.snapListeners.delete(fn); }
  onAlert(fn: (a: AlertItem) => void) { this.alertListeners.add(fn); return () => this.alertListeners.delete(fn); }
  getConfig(): MonitorConfig { return this.config; }

  start(): void {
    this.loadLocalProfile();
    const adopted = this.manageKernel ? this.kernel.adopt() : false;
    if (adopted) logDiag('kernel', 'adopted running detached mihomo', { pid: this.kernel.getPid() });
    if (this.manageKernel && (this.config.autoEnableProxyOnStart ?? true)) {
      this.startupAutoProxyPending = true;
    }
    if (this.manageKernel && !adopted && (this.config.autoSelectNodeOnStart ?? true)) {
      this.startupAutoSelectPending = true;
    }
    void this.tick();
    this.tickTimer = setInterval(() => void this.tick(), 1000);
    setTimeout(() => void this.syncOfficial(false), 1500);
    this.resetSyncTimer();
    try { this.quotaEngine.start(); } catch { /* isolated */ }
  }

  stop(opts?: { stopKernel?: boolean }): void {
    try { this.quotaEngine.stop(); } catch { /* isolated */ }
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.syncTimer) clearInterval(this.syncTimer);
    if (this.syncRetryTimer) clearTimeout(this.syncRetryTimer);
    if (this.kernel.isRunning()) {
      if (opts?.stopKernel) {
        this.kernel.stop('user-quit');
        disableSystemProxySync();
        syncVergeSysProxy(false);
      } else {
        logDiag('kernel', 'UI exiting while keeping detached mihomo alive', { pid: this.kernel.getPid() });
      }
    }
  }

  onSystemResume(): void {
    this.resumeCooldownUntil = Date.now() + 8_000;
    this.consecutivePingFails = 0;
    logDiag('power', 'system resume detected; entering 8s cooldown');
    this.scheduleQuickSyncRetry(8_500);
  }

  private hasActiveAiLongStream(): boolean {
    return this.latestConnections.some(
      c => !c.isDirect && /googleapis\.com|openai\.com|chatgpt\.com|anthropic\.com|claude\.ai|githubcopilot\.com/i.test(c.host)
    );
  }

  private scheduleQuickSyncRetry(delayMs: number): void {
    if (this.syncRetryTimer) clearTimeout(this.syncRetryTimer);
    this.syncRetryTimer = setTimeout(() => {
      this.syncRetryTimer = null;
      void this.syncOfficial(false);
    }, Math.max(1000, delayMs));
  }

  private resetSyncTimer(): void {
    if (this.syncTimer) clearInterval(this.syncTimer);
    const ms = Math.max(1, this.config.syncIntervalMin || 2) * 60_000;
    this.syncTimer = setInterval(() => void this.syncOfficial(false), ms);
  }

  private loadLocalProfile(): void {
    this.profilesCache = null;
    try {
      this.meta = readClashProfileMeta();
      if (!this.meta) return;
      this.profileName = this.meta.name;
      if (!this.currentGroup) this.currentGroup = this.meta.selectedGroup;
      if (!this.currentNode) this.currentNode = this.meta.selectedNode;
      const local = readLocalProfileCache(this.meta);
      if (local.proxyNames.length > 0 && (!this.connected || this.proxyNames.length === 0)) this.proxyNames = local.proxyNames;
      if (local.balanceCny !== null && (this.officialSyncedAt === null || (local.syncedAt > 0 && local.syncedAt > this.officialSyncedAt))) {
        this.applyOfficial(local);
      }
    } catch { /* ignore */ }
  }

  private applyOfficial(res: OfficialSyncResult, updateProxyList = false): void {
    if (res.balanceCny !== null) {
      this.officialBalanceCny = res.balanceCny;
      this.sinceSyncDeductedCny = 0;
    }
    if (res.accountStatus) this.accountStatus = res.accountStatus;
    if (res.proxyNames.length > 0 && (updateProxyList || !this.connected || this.proxyNames.length === 0)) this.proxyNames = res.proxyNames;
    if (res.totalBytes > 0) this.subTotal = res.totalBytes;
    if (res.uploadBytes > 0 || res.downloadBytes > 0) {
      this.subUpload = res.uploadBytes;
      this.subDownload = res.downloadBytes;
    }
    if (res.expireTs) this.subExpire = res.expireTs;
    this.officialSyncedAt = res.syncedAt;
    this.lastSyncError = null;
    this.store.setKv('official_state', {
      balanceCny: this.officialBalanceCny,
      accountStatus: this.accountStatus,
      syncedAt: this.officialSyncedAt,
      uploadBytes: this.subUpload,
      downloadBytes: this.subDownload,
      totalBytes: this.subTotal,
      expireTs: this.subExpire
    });
    this.emit();
  }

  private async fetchSubGuarded(url: string, manual: boolean): Promise<OfficialSyncResult> {
    if (this.subInFlight) return this.subInFlight;
    const now = Date.now();
    if (!manual) {
      if (now < this.subBackoffUntil) {
        if (this.subLastFetchRes) return this.subLastFetchRes;
        throw new Error(`订阅限流退避中（约 ${Math.ceil((this.subBackoffUntil - now) / 60_000)} 分钟后恢复）`);
      }
      const minGapMs = Math.max(25_000, Math.min(4 * 60_000, Math.round((this.config.syncIntervalMin || 2) * 60_000 * 0.75)));
      if (this.subLastFetchRes && now - this.subLastFetchAt < minGapMs) return this.subLastFetchRes;
    }
    const proxyPort = this.connected ? (this.mixedPort || 7897) : undefined;
    const p = fetchOfficialSubscription(url, { proxyPort }).then(res => {
      this.subBackoffHits = 0;
      this.subBackoffUntil = 0;
      this.subLastFetchRes = res;
      this.subLastFetchAt = Date.now();
      return res;
    }).catch((e: any) => {
      if (e?.status === 429 || e?.status === 403 || e?.status === 503) {
        this.subBackoffHits = Math.min(4, this.subBackoffHits + 1);
        const waitMs = e?.retryAfterSec
          ? Math.max(60_000, e.retryAfterSec * 1000)
          : Math.min(60, 10 * Math.pow(2, this.subBackoffHits - 1)) * 60_000;
        this.subBackoffUntil = Date.now() + waitMs;
        this.pushAlert('sub-429', 'warn', '订阅接口触发限流保护', `机场返回 HTTP ${e.status}，已自动退避 ${Math.round(waitMs / 60_000)} 分钟避免风控`, 60_000);
      }
      throw e;
    }).finally(() => { this.subInFlight = null; });
    this.subInFlight = p;
    return p;
  }

  async syncOfficial(manual = true): Promise<MonitorSnapshot> {
    if (this.syncing) return this.getSnapshot(true);
    if (!manual && Date.now() < this.resumeCooldownUntil) {
      this.scheduleQuickSyncRetry(this.resumeCooldownUntil - Date.now() + 500);
      return this.getSnapshot(true);
    }
    this.loadLocalProfile();
    const url = (this.config.customSubUrl && this.config.customSubUrl !== '***configured***'
      ? this.config.customSubUrl : '') || this.meta?.url || '';
    if (!url) {
      this.lastSyncError = '未检测到订阅链接，可在设置中手动填入';
      this.emit();
      return this.getSnapshot(true);
    }
    this.syncing = true;
    this.emit();
    try {
      const res = await this.fetchSubGuarded(url, manual);
      this.consecutiveBgSyncFails = 0;
      if (this.syncRetryTimer) { clearTimeout(this.syncRetryTimer); this.syncRetryTimer = null; }
      this.applyOfficial(res);
    } catch (e: any) {
      if (!manual && e?.isNetworkError) {
        this.consecutiveBgSyncFails += 1;
        this.scheduleQuickSyncRetry(this.consecutiveBgSyncFails === 1 ? 15_000 : this.consecutiveBgSyncFails === 2 ? 45_000 : 120_000);
        if (this.consecutiveBgSyncFails >= 2) this.lastSyncError = e?.message || '同步失败';
      } else {
        this.lastSyncError = e?.message || '同步失败';
      }
    } finally {
      this.syncing = false;
      this.emit();
    }
    return this.getSnapshot(true);
  }

  updateConfig(patch: Partial<MonitorConfig>): MonitorSnapshot {
    const clean = { ...patch };
    if (clean.customSubUrl === '***configured***') delete clean.customSubUrl;
    if (clean.customApiSecret === '***') delete clean.customApiSecret;
    const prevInterval = this.config.syncIntervalMin;
    const prevApiOn = Boolean(this.config.codexApiVisible);
    this.config = { ...this.config, ...clean };
    this.store.saveConfig(this.config);
    if ((clean.codexApiVisible === true && !prevApiOn) || (this.config.codexApiVisible && (clean.codexApiDshProvider !== undefined || clean.codexApiProfiles !== undefined || clean.codexApiCustomProviders !== undefined || clean.codexApiHiddenProviders !== undefined))) {
      void this.quotaEngine.refreshCodexApi(clean.codexApiVisible === true && !prevApiOn);
    }
    if (clean.syncIntervalMin && clean.syncIntervalMin !== prevInterval) this.resetSyncTimer();
    if (clean.customApiUrl !== undefined || clean.customApiSecret !== undefined) this.endpoint = null;
    if (clean.customKernelPath !== undefined) this.lastKernelTry = 0;
    this.emit();
    return this.getSnapshot(true);
  }

  private async syncGlobalProxy(node: string): Promise<void> {
    if (!this.endpoint || !node || this.lastGlobalNode === node) return;
    await mihomoApi.selectProxy(this.endpoint, 'GLOBAL', node).catch(() => {});
    this.lastGlobalNode = node;
    syncSelectedNodeToProfiles(this.meta?.uid || '', 'GLOBAL', node);
  }

  async selectNode(node: string): Promise<MonitorSnapshot> {
    if (this.endpoint && this.currentGroup && node) {
      const prev = this.currentNode;
      logDiag('proxy', 'selectNode', { from: prev, to: node });
      await mihomoApi.selectProxy(this.endpoint, this.currentGroup, node);
      await this.syncGlobalProxy(node);
      this.currentNode = node;
      this.consecutivePingFails = 0;
      syncSelectedNodeToProfiles(this.meta?.uid || '', this.currentGroup, node);
      await this.pollProxies();
      void this.pingCurrentNode(true);
      void this.probeCurrentNodePurity(false);
      this.emit();
    }
    return this.getSnapshot(true);
  }

  private savePurityState(): void {
    this.store.setKv('ip_purity_cache', this.purityCache);
    this.store.setKv('node_ip_map', this.nodeIpMap);
    this.store.setKv('used_ip_history', this.usedIpHistory);
  }

  private async ensurePurityForIp(ip: string, force = false): Promise<IpPurityRecord | null> {
    const cached = this.purityCache[ip];
    if (!force && cached && Date.now() - cached.checkedAt < 24 * 3600_000) return cached;
    const fresh = await fetchIpNetCoffeePurity(ip);
    if (fresh) { this.purityCache[ip] = fresh; this.savePurityState(); }
    return fresh || cached || null;
  }

  private markIpUsed(ip: string, trustScore: number, node: string): void {
    const now = Date.now();
    const prev = this.usedIpHistory[ip];
    this.usedIpHistory[ip] = prev
      ? { ...prev, trustScore, lastUsedAt: now, useCount: prev.useCount + 1, lastNode: node }
      : { ip, trustScore, firstUsedAt: now, lastUsedAt: now, useCount: 1, lastNode: node };
    this.savePurityState();
  }

  async probeCurrentNodePurity(force = false): Promise<MonitorSnapshot> {
    if (!this.endpoint || !this.currentNode || this.probingPurity || this.proxyMode === 'direct') return this.getSnapshot(true);
    const node = this.currentNode;
    const cachedMap = this.nodeIpMap[node];
    if (!force && cachedMap && Date.now() - cachedMap.checkedAt < 12 * 3600_000 && this.purityCache[cachedMap.ip]) {
      this.markIpUsed(cachedMap.ip, this.purityCache[cachedMap.ip].trustScore, node);
      this.emit();
      return this.getSnapshot(true);
    }
    const ip = await probeExitIpViaProxy(this.mixedPort || 7897);
    if (ip && this.currentNode === node) {
      this.nodeIpMap[node] = { ip, checkedAt: Date.now() };
      const rec = await this.ensurePurityForIp(ip, force);
      if (rec) this.markIpUsed(ip, rec.trustScore, node);
      this.emit();
    }
    return this.getSnapshot(true);
  }

  async probeRegionPurity(force = false): Promise<MonitorSnapshot> {
    if (!this.endpoint || !this.currentGroup || this.proxyMode === 'direct') return this.getSnapshot(true);
    if (!force || this.proxyMode === 'global') return this.probeCurrentNodePurity(force);
    if (this.purityInFlight) return this.purityInFlight;
    const run = (async () => {
      this.probingPurity = true;
      this.emit();
      const prevNode = this.currentNode;
      try {
        const lock = (this.config.lockRegion || '').trim();
        const targetCode = lock || (this.config.regionOrder?.[0] || '') || parseNodeRegion(this.currentNode).code;
        const candidates = this.getSnapshot(true).allNodes.filter(n =>
          (!targetCode || parseNodeRegion(n.name).code === targetCode)
          && typeof n.delayMs === 'number' && n.delayMs > 0 && n.delayMs < 1500
        ).slice(0, 6);
        const ipsToCheck = new Set<string>();
        for (const c of candidates) {
          await mihomoApi.selectProxy(this.endpoint!, this.currentGroup, c.name);
          await new Promise(r => setTimeout(r, 180));
          const ip = await probeExitIpViaProxy(this.mixedPort || 7897, 3500);
          if (ip) {
            this.nodeIpMap[c.name] = { ip, checkedAt: Date.now() };
            ipsToCheck.add(ip);
          }
        }
        await Promise.all([...ipsToCheck].map(ip => this.ensurePurityForIp(ip, true)));
        this.savePurityState();
      } finally {
        if (prevNode && this.proxyNames.includes(prevNode)) {
          await mihomoApi.selectProxy(this.endpoint!, this.currentGroup, prevNode).catch(() => {});
          this.currentNode = prevNode;
        }
        this.probingPurity = false;
        this.purityInFlight = null;
        this.emit();
      }
      return this.getSnapshot(true);
    })();
    this.purityInFlight = run;
    return run;
  }

  async pingCurrentNode(manual = false): Promise<MonitorSnapshot> {
    if (!this.endpoint || !this.currentNode || this.pingingCurrent) return this.getSnapshot(true);
    if (!manual && (this.proxyDownBps + this.proxyUpBps > 1024 || this.hasActiveAiLongStream())) {
      this.consecutivePingFails = 0;
      this.lastPingNode = this.currentNode;
      return this.getSnapshot(true);
    }
    this.pingingCurrent = true;
    const node = this.currentNode;
    let measured = -1;
    try {
      const r = await mihomoApi.testProxyDelay(this.endpoint, node);
      measured = typeof r?.delay === 'number' && r.delay > 0 ? r.delay : -1;
      this.nodeDelays.set(node, measured);
    } catch {
      this.nodeDelays.set(node, -1);
    } finally {
      this.pingingCurrent = false;
      this.lastPingNode = node;
      if (!isNodeDead(measured)) this.consecutivePingFails = 0;
      else this.consecutivePingFails += 1;
      this.emit();
    }
    if (isNodeDead(measured) && !manual && this.manageKernel && this.systemProxyEnabled && (this.config.autoRecoverOnTimeout ?? true) && !this.recoveringTimeout) {
      logDiag('health', 'pingCurrentNode timed out; scheduling recovery check', { node, fails: this.consecutivePingFails });
      void this.recoverFromTimeout(node);
    }
    return this.getSnapshot(true);
  }

  private async recoverFromTimeout(deadNode: string): Promise<void> {
    if (this.recoveringTimeout || !this.endpoint) return;
    this.recoveringTimeout = true;
    try {
      for (let retry = 0; retry < 3; retry += 1) {
        await new Promise(r => setTimeout(r, 3000));
        if (this.currentNode !== deadNode || !this.endpoint) return;
        if (this.proxyDownBps + this.proxyUpBps > 1024 || this.hasActiveAiLongStream()) {
          this.consecutivePingFails = 0;
          logDiag('health', 'aborted recovery because active AI/proxy stream detected', { node: deadNode });
          return;
        }
        const recheck = await mihomoApi.testProxyDelay(this.endpoint, deadNode).catch(() => null);
        if (recheck && typeof recheck.delay === 'number' && !isNodeDead(recheck.delay)) {
          this.nodeDelays.set(deadNode, recheck.delay);
          this.consecutivePingFails = 0;
          this.emit();
          return;
        }
      }
      if (!(await checkDirectInternetOnline())) {
        this.pushAlert('local-offline', 'warn', '本地网络疑似断开', '直连检测未通，已跳过节点切换与订阅更新以避免误操作', 120_000);
        logDiag('health', 'skipped recovery: direct internet offline');
        return;
      }
      const canSubUpdate = this.kernel.isRunning() && (this.config.autoUpdateOnSingleTimeout ?? true) && !this.hasActiveAiLongStream();
      logDiag('health', 'triggering smartSelectNode recovery', { deadNode, canSubUpdate });
      await this.smartSelectNode({ retest: true, allowSubUpdate: canSubUpdate, forceSwitch: true });
    } finally {
      this.recoveringTimeout = false;
    }
  }

  async toggleSystemProxy(next?: boolean): Promise<MonitorSnapshot> {
    const target = typeof next === 'boolean' ? next : !this.systemProxyEnabled;
    if (target && !this.connected && this.manageKernel) {
      this.kernel.start(this.config.customKernelPath);
      await new Promise(r => setTimeout(r, 500));
    }
    this.systemProxyEnabled = await setSystemProxyEnabled(target, this.mixedPort || 7897);
    syncVergeSysProxy(this.systemProxyEnabled);
    this.emit();
    return this.getSnapshot(true);
  }

  async setProxyMode(mode: ProxyMode): Promise<MonitorSnapshot> {
    if (this.endpoint) {
      if (mode === 'global' && this.currentNode) {
        await this.syncGlobalProxy(this.currentNode);
      }
      await mihomoApi.patchConfigs(this.endpoint, { mode });
      this.proxyMode = mode;
      syncClashConfigField({ mode });
      this.emit();
    }
    return this.getSnapshot(true);
  }

  async setCoreOption(patch: { allowLan?: boolean; ipv6?: boolean }): Promise<MonitorSnapshot> {
    if (!this.endpoint) return this.getSnapshot(true);
    const body: Record<string, unknown> = {};
    if (typeof patch.allowLan === 'boolean') { body['allow-lan'] = patch.allowLan; this.allowLan = patch.allowLan; }
    if (typeof patch.ipv6 === 'boolean') { body.ipv6 = patch.ipv6; this.ipv6 = patch.ipv6; }
    await mihomoApi.patchConfigs(this.endpoint, body);
    syncClashConfigField(body);
    this.emit();
    return this.getSnapshot(true);
  }

  async switchProfile(uid: string): Promise<MonitorSnapshot> {
    const res = switchOrImportProfile({ uid });
    if (res && this.endpoint) {
      await mihomoApi.reloadConfig(this.endpoint, res.clashCfgPath);
      this.loadLocalProfile();
      await new Promise(r => setTimeout(r, 350));
      await this.pollProxies();
      this.emit();
    }
    return this.getSnapshot(true);
  }

  async importProfile(name: string, url: string): Promise<MonitorSnapshot> {
    if (!url.trim()) throw new Error('请输入有效的订阅链接');
    const syncRes = await fetchOfficialSubscription(url.trim(), { proxyPort: this.connected ? (this.mixedPort || 7897) : undefined });
    const res = switchOrImportProfile({ name: name.trim() || '新订阅', url: url.trim(), syncRes });
    if (!res) throw new Error('订阅内容无效或缺少 Clash 配置目录');
    this.applyOfficial(syncRes);
    this.loadLocalProfile();
    if (this.endpoint) {
      await mihomoApi.reloadConfig(this.endpoint, res.clashCfgPath);
      await new Promise(r => setTimeout(r, 350));
      await this.pollProxies();
    }
    this.emit();
    return this.getSnapshot(true);
  }

  getConnectionsList(): ConnectionItem[] { return this.latestConnections; }
  async closeConnection(id: string): Promise<void> { if (this.endpoint) await mihomoApi.closeConnection(this.endpoint, id); }
  async closeAllConnections(): Promise<void> { if (this.endpoint) await mihomoApi.closeAllConnections(this.endpoint); }
  async getRulesList(): Promise<RuleItem[]> {
    if (!this.endpoint) return [];
    const r = await mihomoApi.getRules(this.endpoint);
    return r.rules || [];
  }
  async flushDnsCache(): Promise<void> { if (this.endpoint) await mihomoApi.flushFakeIp(this.endpoint); }
  async restartCore(): Promise<MonitorSnapshot> {
    if (this.manageKernel) {
      logDiag('kernel', 'manual restartCore requested');
      this.kernel.stop('manual-restart');
      this.connected = false;
      this.endpoint = null;
      await new Promise(r => setTimeout(r, 300));
      this.kernel.start(this.config.customKernelPath);
    }
    return this.getSnapshot(true);
  }

  async smartSelectNode(opts?: { retest?: boolean; allowSubUpdate?: boolean; forcePurity?: boolean; forceSwitch?: boolean }): Promise<MonitorSnapshot> {
    if (!this.endpoint || !this.currentGroup) return this.getSnapshot(true);
    if (this.smartSelectInFlight) return this.smartSelectInFlight;
    const task = this.smartSelectNodeInner(opts).finally(() => { this.smartSelectInFlight = null; });
    this.smartSelectInFlight = task;
    return task;
  }

  private async smartSelectNodeInner(opts?: { retest?: boolean; allowSubUpdate?: boolean; forcePurity?: boolean; forceSwitch?: boolean }): Promise<MonitorSnapshot> {
    if (!this.endpoint || !this.currentGroup) return this.getSnapshot(true);
    const retest = opts?.retest ?? true;
    const allowSub = opts?.allowSubUpdate ?? (this.config.autoRecoverOnTimeout ?? true);
    const preferPurity = this.config.preferHighPurityIp ?? true;
    const lock = (this.config.lockRegion || '').trim();
    const def = (this.config.defaultNode || '').trim();
    const defMatchesLock = !lock || parseNodeRegion(def).code === lock;
    if (opts?.forceSwitch === false && this.currentNode && this.proxyNames.includes(this.currentNode)) {
      const curMatchesLock = !lock || parseNodeRegion(this.currentNode).code === lock;
      const curMatchesDef = !def || !defMatchesLock || this.currentNode === def;
      if (curMatchesLock && curMatchesDef) {
        const r = await mihomoApi.testProxyDelay(this.endpoint, this.currentNode).catch(() => null);
        const d = typeof r?.delay === 'number' && r.delay > 0 ? r.delay : -1;
        this.nodeDelays.set(this.currentNode, d);
        if (!isNodeDead(d) && d < 1800) {
          await this.syncGlobalProxy(this.currentNode);
          void this.probeCurrentNodePurity(false);
          this.emit();
          return this.getSnapshot(true);
        }
      }
    }
    if (def && defMatchesLock && this.proxyNames.includes(def)) {
      if (retest || !this.nodeDelays.has(def)) {
        try {
          const r = await mihomoApi.testProxyDelay(this.endpoint, def);
          this.nodeDelays.set(def, typeof r?.delay === 'number' && r.delay > 0 ? r.delay : -1);
        } catch { this.nodeDelays.set(def, -1); }
      }
      if (!isNodeDead(this.nodeDelays.get(def))) {
        return def !== this.currentNode ? this.selectNode(def) : this.getSnapshot(true);
      }
    }
    if (retest || this.nodeDelays.size < 2) await this.testNodeDelays();
    let res = pickBestNodeWithStatus(this.getSnapshot(true).allNodes, def, this.config.regionOrder || [], lock, preferPurity);
    if (!res.alive && allowSub && Date.now() - this.lastAutoSubUpdate > 600_000) {
      this.lastAutoSubUpdate = Date.now();
      this.pushAlert('auto-recover', 'info', '锁定地区节点全超时，正在更新订阅', `${lock ? `锁定地区 ${lock}` : '全部节点'} 均无响应，拉取最新订阅并重测…`, 60_000);
      const up = await this.updateNodesInternal(false);
      if (up.reloaded) {
        await new Promise(r => setTimeout(r, 600));
        this.nodeDelays.clear();
        await this.testNodeDelays();
        res = pickBestNodeWithStatus(this.getSnapshot(true).allNodes, def, this.config.regionOrder || [], lock, preferPurity);
      }
      if (res.alive && res.node) {
        const sc = typeof res.node.purityScore === 'number' ? ` · 纯净度 ${res.node.purityScore}` : '';
        this.pushAlert('auto-recover-ok', 'info', '已自动更新节点并恢复', `已切换至 ${res.node.name}（¥${res.node.pricePerGb.toFixed(2)}/G${sc}）`, 60_000);
      } else {
        this.pushAlert('auto-recover-fail', 'warn', '更新节点后仍超时', `${lock ? `锁定地区 ${lock}` : '节点'} 仍无可用响应，请检查本地网络`, 120_000);
      }
    }
    if (res.node && res.node.name !== this.currentNode) return this.selectNode(res.node.name);
    if (res.node) {
      await this.syncGlobalProxy(res.node.name);
      void this.probeCurrentNodePurity(false);
    }
    this.emit();
    return this.getSnapshot(true);
  }

  async testNodeDelays(): Promise<MonitorSnapshot> {
    if (!this.endpoint || !this.currentGroup || this.testingDelays) return this.getSnapshot(true);
    this.testingDelays = true;
    this.emit();
    try {
      const delays = await mihomoApi.testGroupDelay(this.endpoint, this.currentGroup);
      for (const n of this.proxyNames) {
        if (isInfoNode(n)) continue;
        const v = delays?.[n];
        this.nodeDelays.set(n, typeof v === 'number' && v > 0 ? v : -1);
      }
      await this.pollProxies();
    } catch { /* timeout */ }
    finally {
      this.testingDelays = false;
      this.emit();
    }
    return this.getSnapshot(true);
  }

  private async updateNodesInternal(manual: boolean): Promise<{ reloaded: boolean; changedNodes: string[] }> {
    if (this.updatingNodes) return { reloaded: false, changedNodes: [] };
    this.loadLocalProfile();
    const url = (this.config.customSubUrl && this.config.customSubUrl !== '***configured***'
      ? this.config.customSubUrl : '') || this.meta?.url || '';
    if (!url) { this.lastSyncError = '未检测到订阅链接'; this.emit(); return { reloaded: false, changedNodes: [] }; }
    this.updatingNodes = true;
    this.emit();
    const prevNode = this.currentNode;
    let reloaded = false;
    let changedNodes: string[] = [];
    try {
      const res = await this.fetchSubGuarded(url, manual);
      this.applyOfficial(res, true);
      if (this.meta && this.endpoint) {
        const applied = applySubscriptionToClash(this.meta, res, this.mixedPort);
        if (applied && (applied.proxiesChanged || manual)) {
          changedNodes = applied.changedNodes;
          for (const n of changedNodes) delete this.nodeIpMap[n];
          if (applied.proxiesChanged) {
            if (!manual && this.hasActiveAiLongStream()) {
              logDiag('reload', 'deferred auto reloadConfig while AI stream active', { changed: changedNodes.length });
            } else {
              logDiag('reload', 'calling mihomoApi.reloadConfig', { manual, changed: changedNodes.length });
              try {
                await mihomoApi.reloadConfig(this.endpoint, applied.cvPath);
                reloaded = true;
              } catch (reloadErr: any) {
                logDiag('reload', 'reloadConfig failed; rolling back clash-verge.yaml', { err: reloadErr?.message || String(reloadErr) });
                if (applied.prevCvRaw) {
                  try { const tmp = `${applied.cvPath}.rb`; fs.writeFileSync(tmp, applied.prevCvRaw, 'utf8'); fs.renameSync(tmp, applied.cvPath); } catch { /* ignore */ }
                }
                throw reloadErr;
              }
            }
            if (reloaded) {
              await new Promise(r => setTimeout(r, 350));
              await this.pollProxies();
              if (prevNode && this.proxyNames.includes(prevNode) && this.currentGroup) {
                await mihomoApi.selectProxy(this.endpoint, this.currentGroup, prevNode).catch(() => {});
                await this.syncGlobalProxy(prevNode);
                await this.pollProxies();
              }
            }
          }
          this.savePurityState();
        }
      }
    } catch (e: any) {
      this.lastSyncError = e?.message || '更新节点失败';
    } finally {
      this.updatingNodes = false;
      this.emit();
    }
    return { reloaded, changedNodes };
  }

  async updateNodesFromSubscription(): Promise<MonitorSnapshot> {
    await this.updateNodesInternal(true);
    return this.getSnapshot(true);
  }

  getDayDetail(date: string): DayDetailResp {
    return { date, row: this.store.getDayRow(date), nodes: this.store.getNodeBreakdown(date) };
  }

  getHistory(days = 90) {
    return this.store.getDailyHistory(days);
  }

  private pushAlert(key: string, level: AlertItem['level'], title: string, message: string, cooldownMs = 15 * 60_000): void {
    const now = Date.now();
    if (now - (this.alertCooldown.get(key) || 0) < cooldownMs) return;
    this.alertCooldown.set(key, now);
    const item: AlertItem = { id: `${key}-${now}`, level, title, message, timestamp: now };
    this.alerts = [item, ...this.alerts].slice(0, 12);
    for (const fn of this.alertListeners) fn(item);
  }

  private async tick(): Promise<void> {
    if (this.tickInFlight) return;
    this.tickInFlight = true;
    try {
      await this.tickInner();
    } finally {
      this.tickInFlight = false;
    }
  }

  private async tickInner(): Promise<void> {
    const nowWall = Date.now();
    if (nowWall - this.lastTickAt > 20_000) this.onSystemResume();
    this.lastTickAt = nowWall;
    this.tickCount += 1;
    if (!this.endpoint || !this.connected) {
      this.endpoint = discoverMihomoEndpoint(
        this.config.customApiUrl, this.config.customApiSecret,
        this.meta?.externalController, this.meta?.secret
      );
    }
    if (!this.endpoint) {
      this.offlineDeadProxyTicks += 1;
      if (this.manageKernel && this.config.autoStartCore && Date.now() - this.lastKernelTry > 10_000) {
        this.lastKernelTry = Date.now();
        if (this.kernel.start(this.config.customKernelPath)) {
          if (this.wasSysProxyEnabled) this.startupAutoProxyPending = true;
          setTimeout(() => void this.tick(), 350);
        }
      }
      if (this.manageKernel && !this.kernel.isRunning() && this.offlineDeadProxyTicks === 15) {
        const ps = await readSystemProxyState();
        if (ps.enabled && ps.server === `127.0.0.1:${this.mixedPort || 7897}`) {
          this.wasSysProxyEnabled = true;
          await setSystemProxyEnabled(false).catch(() => {});
          syncVergeSysProxy(false);
          this.systemProxyEnabled = false;
          logDiag('sysproxy', 'auto-disabled dead local system proxy after 15s offline');
          this.pushAlert('dead-proxy', 'warn', '代理内核未运行，已自动关闭系统代理', '已自动放行直连网络避免国内外断网；内核恢复后将自动重连', 60_000);
        }
      }
      this.connected = false;
      this.latestConnections = [];
      this.proxyDownBps = 0; this.proxyUpBps = 0;
      this.speedHistory = [...this.speedHistory.slice(1), 0];
      this.emit();
      return;
    }
    try {
      this.offlineDeadProxyTicks = 0;
      if (!this.connected) {
        const ver = await mihomoApi.getVersion(this.endpoint);
        this.clashVersion = ver.version || 'mihomo';
        this.connected = true;
        this.connSeeded = false;
        this.connMap.clear();
        await this.pollProxies();
        if (this.startupAutoProxyPending) {
          this.startupAutoProxyPending = false;
          try {
            const cf = await mihomoApi.getConfigs(this.endpoint);
            if (cf?.['mixed-port']) this.mixedPort = cf['mixed-port'];
          } catch { /* ignore */ }
          const curPs = await readSystemProxyState();
          const expSrv = `127.0.0.1:${this.mixedPort || 7897}`;
          if (curPs.enabled && curPs.server === expSrv) {
            this.systemProxyEnabled = true;
            this.wasSysProxyEnabled = true;
          } else {
            await this.toggleSystemProxy(true);
          }
        }
        if (this.currentNode) await this.syncGlobalProxy(this.currentNode);
        if (this.startupAutoSelectPending) {
          this.startupAutoSelectPending = false;
          const hasPolicy = Boolean(this.config.lockRegion) || Boolean(this.config.defaultNode) || (this.config.regionOrder?.length ?? 0) > 0;
          if (hasPolicy) void this.smartSelectNode({ retest: true, allowSubUpdate: true, forceSwitch: false });
          else void this.probeCurrentNodePurity(false);
        }
      }
      if (this.tickCount % 3 === 0) await this.pollProxies();
      if (this.tickCount % 5 === 1) {
        const ps = await readSystemProxyState();
        this.systemProxyEnabled = ps.enabled;
        this.wasSysProxyEnabled = ps.enabled;
        try {
          const cf = await mihomoApi.getConfigs(this.endpoint);
          const m = String(cf.mode || 'rule').toLowerCase();
          if (m === 'rule' || m === 'global' || m === 'direct') this.proxyMode = m;
          if (cf['mixed-port']) this.mixedPort = cf['mixed-port'];
          if (typeof cf['allow-lan'] === 'boolean') this.allowLan = cf['allow-lan'];
          if (typeof cf.ipv6 === 'boolean') this.ipv6 = cf.ipv6;
        } catch { /* ignore */ }
        const expectedSrv = `127.0.0.1:${this.mixedPort || 7897}`;
        if (ps.enabled && this.kernel.isRunning() && ps.server !== expectedSrv) {
          void setSystemProxyEnabled(true, this.mixedPort || 7897).catch(() => {});
        }
      }
      if (this.tickCount % 15 === 0) this.loadLocalProfile();
      if (this.currentNode && Date.now() >= this.resumeCooldownUntil && (this.tickCount % 60 === 5 || this.lastPingNode !== this.currentNode)) {
        void this.pingCurrentNode(false);
      }

      const resp = await mihomoApi.getConnections(this.endpoint);
      const conns = resp.connections || [];
      let pDown = 0, pUp = 0, dDown = 0, dUp = 0, pCount = 0;
      const seen = new Set<string>();
      const snapConns: ConnectionItem[] = [];
      for (const c of conns) {
        seen.add(c.id);
        const leaf = (c.chains && c.chains[0]) || 'DIRECT';
        const isDirect = DIRECT_SET.has(leaf.toUpperCase());
        const m = c.metadata || {};
        snapConns.push({
          id: c.id,
          host: m.host || `${m.destinationIP || ''}${m.destinationPort ? ':' + m.destinationPort : ''}` || 'unknown',
          process: m.process || '',
          rule: c.rule ? `${c.rule}${c.rulePayload ? '(' + c.rulePayload + ')' : ''}` : '',
          chain: leaf,
          isDirect,
          upload: c.upload,
          download: c.download,
          start: c.start || ''
        });
        if (!isDirect) pCount += 1;
        const prev = this.connMap.get(c.id);
        this.connMap.set(c.id, { up: c.upload, down: c.download });
        if (!this.connSeeded) continue;
        const du = prev ? Math.max(0, c.upload - prev.up) : c.upload;
        const dd = prev ? Math.max(0, c.download - prev.down) : c.download;
        if (du === 0 && dd === 0) continue;
        if (isDirect) { dUp += du; dDown += dd; continue; }
        pUp += du; pDown += dd;
        const price = parseNodePrice(leaf, this.config, this.subTotal).pricePerGb;
        const cost = ((du + dd) / GB) * price;
        this.sinceSyncDeductedCny += cost;
        const est = this.getEstimatedBalance();
        this.store.recordDelta(leaf, price, du, dd, cost, est);
      }
      for (const id of this.connMap.keys()) if (!seen.has(id)) this.connMap.delete(id);
      this.connSeeded = true;
      this.latestConnections = snapConns.sort((a, b) => (b.download + b.upload) - (a.download + a.upload)).slice(0, 120);
      this.proxyDownBps = pDown; this.proxyUpBps = pUp;
      this.directDownBps = dDown; this.directUpBps = dUp;
      this.activeProxyConns = pCount;
      this.speedHistory = [...this.speedHistory.slice(1), pDown + pUp];
      this.evaluateAlerts();
    } catch {
      this.connected = false;
      this.endpoint = null;
      this.proxyDownBps = 0; this.proxyUpBps = 0;
      this.speedHistory = [...this.speedHistory.slice(1), 0];
    }
    this.emit();
  }

  private async pollProxies(): Promise<void> {
    if (!this.endpoint || this.probingPurity) return;
    const { proxies } = await mihomoApi.getProxies(this.endpoint);
    if (!proxies) return;
    const names = Object.keys(proxies);
    for (const [k, p] of Object.entries(proxies)) {
      const last = p.history && p.history.length > 0 ? p.history[p.history.length - 1] : null;
      if (last && typeof last.delay === 'number' && last.delay > 0) this.nodeDelays.set(k, last.delay);
    }
    const bal = parseBalanceFromNames(names);
    const prevMihomoBal = this.lastMihomoBalanceCny;
    if (bal.balanceCny !== null) this.lastMihomoBalanceCny = bal.balanceCny;
    const mihomoBalChanged = bal.balanceCny !== null && prevMihomoBal !== null && Math.abs(bal.balanceCny - prevMihomoBal) >= 0.005;
    if (bal.balanceCny !== null && (this.officialBalanceCny === null || mihomoBalChanged)) {
      this.officialBalanceCny = bal.balanceCny;
      this.sinceSyncDeductedCny = 0;
      if (bal.accountStatus) this.accountStatus = bal.accountStatus;
      this.officialSyncedAt = mihomoBalChanged ? Date.now() : (this.meta?.updated || Date.now());
    }
    const preferred = proxies[this.profileName]
      || proxies[this.currentGroup]
      || Object.values(proxies).find(p => p.type === 'Selector' && p.name !== 'GLOBAL' && p.now);
    if (preferred && preferred.now) {
      this.currentGroup = preferred.name;
      let resolved = preferred.now;
      const visited = new Set<string>();
      while (proxies[resolved]?.now && !visited.has(resolved)) {
        visited.add(resolved);
        resolved = proxies[resolved].now!;
      }
      this.currentNode = resolved;
      if (proxies.GLOBAL?.now) this.lastGlobalNode = proxies.GLOBAL.now;
      if (this.proxyMode === 'global' && proxies.GLOBAL?.now && !DIRECT_SET.has(proxies.GLOBAL.now.toUpperCase())) {
        let gNode = proxies.GLOBAL.now;
        const gv = new Set<string>();
        while (proxies[gNode]?.now && !gv.has(gNode)) { gv.add(gNode); gNode = proxies[gNode].now!; }
        if (gNode && !DIRECT_SET.has(gNode.toUpperCase())) this.currentNode = gNode;
      }
      if (Array.isArray(preferred.all)) {
        this.proxyNames = preferred.all.filter(n => !DIRECT_SET.has(n.toUpperCase()));
      }
    }
  }

  private getEstimatedBalance(): number | null {
    if (this.officialBalanceCny === null) return null;
    return Math.max(0, Number((this.officialBalanceCny - this.sinceSyncDeductedCny).toFixed(4)));
  }

  private evaluateAlerts(): void {
    const est = this.getEstimatedBalance();
    if (est !== null && est <= this.config.lowBalanceCny) {
      this.pushAlert('low-bal', est <= 2 ? 'danger' : 'warn', '梯子余额偏低', `当前预估剩余 ¥${est.toFixed(2)}，低于预警线 ¥${this.config.lowBalanceCny}`);
    }
    const today = this.store.getDailyHistory(1).find(r => r.date === todayKey());
    if (today && this.config.dailyBudgetCny > 0 && today.costCny >= this.config.dailyBudgetCny) {
      this.pushAlert('daily-budget', 'warn', '今日消费已达预算', `今日代理消耗 ¥${today.costCny.toFixed(3)}，已超过预算 ¥${this.config.dailyBudgetCny}`);
    }
    const curPrice = parseNodePrice(this.currentNode, this.config, this.subTotal);
    if (this.currentNode && curPrice.isHighPrice && this.lastAlertedHighNode !== this.currentNode) {
      this.lastAlertedHighNode = this.currentNode;
      this.pushAlert('high-node', 'info', '已切换至高价节点', `${this.currentNode}（¥${curPrice.pricePerGb.toFixed(2)}/GB）`, 60_000);
    }
  }

  getSnapshot(redact = true): MonitorSnapshot {
    const history = this.store.getDailyHistory(30);
    const todayStr = todayKey();
    const monthPrefix = todayStr.slice(0, 7);
    const todayRow = history.find(r => r.date === todayStr);
    const monthRows = history.filter(r => r.date.startsWith(monthPrefix));
    const curInfo = parseNodePrice(this.currentNode, this.config, this.subTotal);
    const allNodes: NodePriceInfo[] = this.proxyNames
      .filter(n => !isInfoNode(n) && n !== '自动选择' && n !== '故障转移')
      .map(n => {
        const ip = this.nodeIpMap[n]?.ip || null;
        const rec = ip ? this.purityCache[ip] : null;
        const purityLabel = rec ? (rec.isResidential ? '住宅' : rec.trustScore >= 80 ? '纯净' : rec.trustScore >= 60 ? '良好' : '风险') : null;
        return {
          ...parseNodePrice(n, this.config, this.subTotal),
          delayMs: this.nodeDelays.get(n) ?? null,
          exitIp: ip,
          purityScore: rec ? rec.trustScore : null,
          purityLabel,
          usedBefore: Boolean(ip && this.usedIpHistory[ip])
        };
      });
    const curIp = this.currentNode ? (this.nodeIpMap[this.currentNode]?.ip || null) : null;
    const curRec = curIp ? this.purityCache[curIp] : null;
    const curDetail = curRec && curIp
      ? `${curRec.isResidential ? '住宅' : '机房'} · ${curRec.trustScore >= 80 ? '纯净' : curRec.trustScore >= 60 ? '良好' : '风险'}${curRec.asn ? ` · AS${curRec.asn}` : ''}${this.usedIpHistory[curIp] ? ' · 已用过' : ''}`
      : '';

    const nowTs = Date.now();
    if (!this.profilesCache || nowTs - this.profilesCache.at > 10_000) {
      this.profilesCache = { at: nowTs, ...listRemoteProfiles() };
    }
    const { currentUid, profiles } = this.profilesCache;
    const coreMode: CoreMode = !this.connected ? 'offline' : this.kernel.isRunning() ? 'standalone' : 'verge';

    return {
      timestamp: Date.now(),
      connected: this.connected,
      coreMode,
      kernelError: this.connected ? null : this.kernel.getLastError(),
      detectedHostThemePlugin: this.hostThemePlugin,
      clashVersion: this.clashVersion,
      systemProxyEnabled: this.systemProxyEnabled,
      proxyMode: this.proxyMode,
      allowLan: this.allowLan,
      ipv6: this.ipv6,
      mixedPort: this.mixedPort,
      testingDelays: this.testingDelays,
      updatingNodes: this.updatingNodes,
      probingPurity: this.probingPurity,
      currentExitIp: curIp,
      currentPurityScore: curRec ? curRec.trustScore : null,
      currentPurityDetail: curDetail,
      activeProfileUid: currentUid || this.meta?.uid || '',
      profiles,
      profileName: this.profileName,
      accountStatus: this.accountStatus,
      officialBalanceCny: this.officialBalanceCny,
      estimatedBalanceCny: this.getEstimatedBalance(),
      sinceSyncDeductedCny: Number(this.sinceSyncDeductedCny.toFixed(5)),
      officialSyncedAt: this.officialSyncedAt,
      syncing: this.syncing,
      lastSyncError: this.lastSyncError,
      subUploadBytes: this.subUpload,
      subDownloadBytes: this.subDownload,
      subTotalBytes: this.subTotal,
      subExpireTs: this.subExpire,
      currentGroup: this.currentGroup,
      currentNode: this.currentNode,
      currentPricePerGb: curInfo.pricePerGb,
      currentNodeDelayMs: this.currentNode ? (this.nodeDelays.get(this.currentNode) ?? null) : null,
      isHighPriceNode: curInfo.isHighPrice,
      proxyDownBps: this.proxyDownBps,
      proxyUpBps: this.proxyUpBps,
      directDownBps: this.directDownBps,
      directUpBps: this.directUpBps,
      activeProxyConns: this.activeProxyConns,
      todayBytes: todayRow?.totalBytes || 0,
      todayCostCny: todayRow?.costCny || 0,
      monthBytes: monthRows.reduce((s, r) => s + r.totalBytes, 0),
      monthCostCny: monthRows.reduce((s, r) => s + r.costCny, 0),
      speedHistory: this.speedHistory,
      nodeBreakdown: this.store.getNodeBreakdown(todayStr),
      allNodes,
      dailyHistory: history,
      alerts: this.alerts,
      aiQuota: this.getQuotaSnapshotSafe(),
      config: redact ? sanitizeConfig(this.config) : this.config
    };
  }

  private getQuotaSnapshotSafe(): AiQuotaSnapshot {
    try { return this.quotaEngine.getSnapshot(); }
    catch { return { detectedApps: [], providers: [], desktopConnected: false, activeEmail: null, syncing: false, lastCheckedAt: null, lastError: null, accounts: [] }; }
  }

  async refreshAiQuota(force = true): Promise<MonitorSnapshot> {
    await this.quotaEngine.refreshLocal(force);
    return this.getSnapshot(true);
  }
  updateQuotaAccountMeta(email: string, patch: { alias?: string; pinned?: boolean; sortOrder?: number }): MonitorSnapshot {
    this.quotaEngine.updateAccountMeta(email, patch);
    return this.getSnapshot(true);
  }
  removeQuotaAccount(email: string): MonitorSnapshot {
    this.quotaEngine.removeAccount(email);
    return this.getSnapshot(true);
  }
  bindManualQuotaCred(email: string, rawJson: string): MonitorSnapshot {
    this.quotaEngine.bindManualCred(email, rawJson);
    return this.getSnapshot(true);
  }
  unbindManualQuotaCred(email: string): MonitorSnapshot {
    this.quotaEngine.unbindManualCred(email);
    return this.getSnapshot(true);
  }
  async manualRefreshQuotaAccount(email: string): Promise<MonitorSnapshot> {
    await this.quotaEngine.manualRefreshAccount(email);
    return this.getSnapshot(true);
  }
  async bindCodexApiKey(apiKey: string, providerKey?: string): Promise<MonitorSnapshot> {
    await this.quotaEngine.bindCodexApiKey(apiKey, providerKey);
    return this.getSnapshot(true);
  }
  unbindCodexApiKey(providerKey?: string): MonitorSnapshot {
    this.quotaEngine.unbindCodexApiKey(providerKey);
    return this.getSnapshot(true);
  }
  probeCodexApiFingerprint(req: import('../shared/types').FingerprintProbeRequest) {
    return this.quotaEngine.probeCodexApiFingerprint(req);
  }

  private emit(): void {
    const snap = this.getSnapshot(true);
    for (const fn of this.snapListeners) fn(snap);
  }
}
