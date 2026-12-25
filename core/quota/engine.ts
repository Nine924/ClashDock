import type { AiAccountQuota, AiProvider, AiProviderStatus, AiQuotaPool, AiQuotaSnapshot, AlertItem, MonitorConfig } from '../../shared/types';
import type { LedgerStore, StoredQuotaAccount } from '../store';
import { detectInstalledAiApps } from './app-detect';
import { CodexApiMonitor } from './codex-api';
import { CodexQuotaReader, codexWindowShortLabel } from './codex-reader';
import { computeQuotaForecast, DEFAULT_CALIBRATION, pickGeminiBottleneck, updateCalibration, type CalibrationState } from './estimator';
import { LocalQuotaReader } from './local-reader';
import { ManualCredVault, manualRefreshWithVault } from './manual-refresh';
import { applyEstimatedResets, computeTightestPct } from './parser';
import { QuotaFileStore } from './quota-store';
import { readAccountTelemetry } from './telemetry';

function pickCodexBottleneck(pools: AiQuotaPool[]): { pct: number | null; label: string | null } {
  const main = pools.find(p => p.poolKey === 'Codex') || pools[0];
  if (!main) return { pct: null, label: null };
  const buckets = [main.fiveHour, main.weekly].filter((b): b is NonNullable<typeof b> => Boolean(b));
  if (!buckets.length) return { pct: null, label: null };
  buckets.sort((a, b) => a.remainingPct - b.remainingPct);
  const top = buckets[0];
  return { pct: top.remainingPct, label: codexWindowShortLabel(top.windowMinutes, top.window) };
}

export interface QuotaEngineHost {
  getConfig: () => MonitorConfig;
  getProxyPort: () => number | undefined;
  onAlert: (alert: AlertItem) => void;
  onChanged: () => void;
}

export class AiQuotaEngine {
  private readonly qStore: QuotaFileStore;
  private readonly host: QuotaEngineHost;
  private readonly reader = new LocalQuotaReader();
  private readonly codexReader = new CodexQuotaReader();
  private readonly codexApi: CodexApiMonitor;
  private readonly vault: ManualCredVault;
  private timer: NodeJS.Timeout | null = null;
  private detectedApps: AiProvider[] = detectInstalledAiApps().detected;
  private desktopConnected = false;
  private activeEmail: string | null = null;
  private codexConnected = false;
  private codexActiveEmail: string | null = null;
  private codexLastCheckedAt: number | null = null;
  private codexLastError: string | null = null;
  private syncing = false;
  private lastCheckedAt: number | null = null;
  private lastError: string | null = null;
  private accountErrors = new Map<string, string>();
  private notifiedResetKeys = new Set<string>();
  private alertCooldown = new Map<string, number>();

  constructor(store: LedgerStore, host: QuotaEngineHost) {
    this.qStore = new QuotaFileStore(store.getDataDirPath());
    this.host = host;
    this.codexApi = new CodexApiMonitor(store.getDataDirPath());
    this.vault = new ManualCredVault(store.getDataDirPath());
  }

  start(): void {
    setTimeout(() => void this.refreshLocal(false), 1200);
    this.timer = setInterval(() => void this.tick(), 15_000);
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  private async tick(): Promise<void> {
    try {
      await this.refreshLocal(false);
      this.checkResetNotifications();
    } catch { /* isolated from VPN engine */ }
  }

  private recordDelta(email: string, prevPools: AiQuotaPool[], nextPools: AiQuotaPool[]): void {
    const prevMap = new Map<string, number>();
    for (const p of prevPools) {
      if (p.fiveHour) prevMap.set(`${p.poolKey}:5h`, p.fiveHour.remainingPct);
      if (p.weekly) prevMap.set(`${p.poolKey}:w`, p.weekly.remainingPct);
    }
    let maxDrop = 0;
    for (const p of nextPools) {
      for (const [suffix, b] of [['5h', p.fiveHour], ['w', p.weekly]] as const) {
        if (!b) continue;
        const prev = prevMap.get(`${p.poolKey}:${suffix}`);
        if (prev !== undefined && prev > b.remainingPct) {
          maxDrop = Math.max(maxDrop, prev - b.remainingPct);
        }
      }
    }
    if (maxDrop > 0.05) this.qStore.recordDelta(email, maxDrop);
  }

  async refreshLocal(forceRefresh = false): Promise<AiQuotaSnapshot> {
    if (this.syncing) return this.getSnapshot();
    this.syncing = true;
    try {
      const det = detectInstalledAiApps({ agyConnected: this.desktopConnected, codexConnected: this.codexConnected });
      this.detectedApps = det.detected;
      if (det.antigravity) await this.refreshAntigravity(forceRefresh);
      else { this.desktopConnected = false; this.activeEmail = null; this.lastError = null; }
      if (det.codex) await this.refreshCodex(forceRefresh);
      else {
        this.codexConnected = false; this.codexActiveEmail = null; this.codexLastError = null;
        if (this.host.getConfig().codexApiVisible) await this.refreshCodexApi(forceRefresh);
      }
      this.detectedApps = detectInstalledAiApps({ agyConnected: this.desktopConnected, codexConnected: this.codexConnected }).detected;
    } finally {
      this.syncing = false;
      this.host.onChanged();
    }
    return this.getSnapshot();
  }

  private async refreshAntigravity(forceRefresh: boolean): Promise<void> {
    try {
      const res = await this.reader.readActiveQuota(forceRefresh);
      this.desktopConnected = res.connected;
      this.lastCheckedAt = Date.now();
      this.lastError = res.error;
      if (res.connected && res.identity?.email) {
        const email = res.identity.email;
        this.activeEmail = email;
        this.accountErrors.delete(email);
        const existing = this.qStore.findAccount(email);
        if (existing && res.pools.length) {
          this.recordDelta(existing.accountKey, existing.pools, res.pools);
          const tel = readAccountTelemetry(email, true);
          const prevCalib = this.loadCalib(email);
          const nextCalib = updateCalibration(prevCalib, tel.totalEqM, existing.pools, res.pools);
          if (nextCalib !== prevCalib) this.saveCalib(email, nextCalib);
        }
        const row: StoredQuotaAccount = {
          accountKey: existing?.accountKey || email, provider: 'antigravity', email,
          alias: existing?.alias || '', pinned: existing?.pinned ?? false,
          sortOrder: existing?.sortOrder ?? this.qStore.listAccounts().length,
          tier: res.identity.tier !== 'UNKNOWN' ? res.identity.tier : (existing?.tier || 'UNKNOWN'),
          tierLabel: res.identity.tier !== 'UNKNOWN' ? res.identity.tierLabel : (existing?.tierLabel || 'Standard'),
          pools: res.pools.length ? res.pools : (existing?.pools || []), source: 'local', lastSyncedAt: Date.now()
        };
        this.qStore.upsertAccount(row);
        this.checkLowQuotaAlert(row);
      } else if (!res.connected) { this.activeEmail = null; }
    } catch (e: any) { this.desktopConnected = false; this.lastError = e?.message || '读取失败'; }
  }

  async refreshCodexApi(forceRefresh = false): Promise<void> {
    const cfg = this.host.getConfig();
    if (!cfg.codexApiVisible) return;
    try {
      const api = await this.codexApi.refresh(cfg, forceRefresh, this.host.getProxyPort(), () => this.host.onChanged());
      const budgetCny = Math.max(0, Number(cfg.codexApiDailyBudgetCny) || 0);
      if (budgetCny > 0 && api.todayCostCny >= budgetCny) {
        const spent = api.todayCostCny;
        this.emitAlert('codex-api-daily-budget', spent >= budgetCny * 1.5 ? 'danger' : 'warn', '今日 AI API 花费超预算', `本地推算今日已用 ¥${spent.toFixed(2)}（预算 ¥${budgetCny}）`);
      }
      const low = Math.max(0, Number(cfg.codexApiLowBalanceUsd) || 0);
      if (api.remoteBalanceEnabled && low > 0 && api.estimatedBalanceUsd !== null && api.estimatedBalanceUsd <= low) {
        this.emitAlert('codex-api-low-bal', api.estimatedBalanceUsd <= low * 0.35 ? 'danger' : 'warn', 'AI API 余额偏低', `${api.providerName} 当前预估剩余 ${api.displayUnit === 'site' ? `$${api.estimatedBalanceUsd.toFixed(2)}` : `¥${(api.estimatedBalanceCny ?? 0).toFixed(2)}`}`);
      }
      this.host.onChanged();
    } catch { /* ignore codex api errors */ }
  }

  private async refreshCodex(forceRefresh: boolean): Promise<void> {
    const cfg = this.host.getConfig();
    const proxyPort = this.host.getProxyPort();
    const apiPromise = cfg.codexApiVisible ? this.refreshCodexApi(forceRefresh) : Promise.resolve();
    try {
      const res = await this.codexReader.readActiveQuota(forceRefresh, proxyPort);
      this.codexConnected = res.connected;
      this.codexLastCheckedAt = Date.now();
      this.codexLastError = res.error;
      if (res.email) {
        const key = `codex:${res.email}`;
        this.codexActiveEmail = res.connected ? res.email : null;
        this.accountErrors.delete(key);
        const existing = this.qStore.findAccount(key);
        if (existing && res.pools.length) this.recordDelta(key, existing.pools, res.pools);
        const row: StoredQuotaAccount = {
          accountKey: key, provider: 'codex', email: res.email,
          alias: existing?.alias || '', pinned: existing?.pinned ?? false,
          sortOrder: existing?.sortOrder ?? this.qStore.listAccounts().length,
          tier: res.tier !== 'UNKNOWN' ? res.tier : (existing?.tier || 'UNKNOWN'),
          tierLabel: res.tier !== 'UNKNOWN' ? res.tierLabel : (existing?.tierLabel || 'Codex'),
          workspaceName: res.workspaceName, credits: res.credits,
          pools: res.pools.length ? res.pools : (existing?.pools || []), source: 'local', lastSyncedAt: Date.now()
        };
        this.qStore.upsertAccount(row);
        this.checkLowQuotaAlert(row);
      } else { this.codexActiveEmail = null; }
    } catch (e: any) { this.codexConnected = false; this.codexLastError = e?.message || 'Codex 读取失败'; }
    await apiPromise;
  }

  private emitAlert(id: string, level: AlertItem['level'], title: string, message: string, cooldownMs = 15 * 60_000): void {
    const now = Date.now();
    if (now - (this.alertCooldown.get(id) || 0) < cooldownMs) return;
    this.alertCooldown.set(id, now);
    this.host.onAlert({ id, level, title, message, timestamp: now });
  }

  private loadCalib(email: string): CalibrationState {
    return { ...DEFAULT_CALIBRATION, ...this.qStore.getCalib(email) };
  }
  private saveCalib(email: string, c: CalibrationState): void {
    this.qStore.setCalib(email, c);
  }

  private checkLowQuotaAlert(row: StoredQuotaAccount): void {
    const cfg = this.host.getConfig();
    const threshold = Math.max(1, Math.min(90, cfg.quotaLowThresholdPct ?? 20));
    if (row.provider === 'codex') {
      const bn = pickCodexBottleneck(row.pools);
      if (bn.pct !== null && bn.pct <= threshold) {
        const label = row.alias || row.email;
        this.emitAlert(`quota-low-${row.accountKey}-${bn.label}`, bn.pct <= 5 ? 'danger' : 'warn', 'Codex 额度偏低', `${label} 的 Codex (${bn.label}池) 仅剩 ${bn.pct.toFixed(0)}%（阈值 ${threshold}%）`);
      }
      return;
    }
    const bn = pickGeminiBottleneck(row.pools);
    if (bn.pct !== null && bn.pct <= threshold) {
      const label = row.alias || row.email;
      const winText = bn.window === 'weekly' ? '周额度' : '5h 额度';
      this.emitAlert(`quota-low-${row.email}-${bn.window}`, bn.pct <= 5 ? 'danger' : 'warn', 'Gemini 额度偏低', `${label} 的 Antigravity Gemini ${winText}仅剩 ${bn.pct.toFixed(0)}%（阈值 ${threshold}%）`);
    }
  }

  private checkResetNotifications(): void {
    if (!(this.host.getConfig().quotaNotifyReset ?? true)) return;
    const now = Date.now();
    const det = new Set(this.detectedApps);
    for (const a of this.qStore.listAccounts()) {
      if (!det.has(a.provider)) continue;
      if ((a.provider === 'antigravity' && a.email === this.activeEmail) || (a.provider === 'codex' && a.email === this.codexActiveEmail)) continue;
      for (const p of a.pools) {
        for (const b of [p.fiveHour, p.weekly]) {
          if (!b || !b.resetAt || b.resetAt > now || b.remainingPct >= 99.5) continue;
          const key = `${a.accountKey}:${p.poolKey}:${b.window}:${b.resetAt}`;
          if (this.notifiedResetKeys.has(key)) continue;
          this.notifiedResetKeys.add(key);
          const name = a.alias || a.email;
          this.emitAlert(`quota-reset-${key}`, 'info', 'AI 额度预计已重置', `${name} 的 ${p.poolLabel}（${b.label || (b.window === '5h' ? '5小时' : '7天周池')}）已过重置时间`, 3600_000);
        }
      }
    }
  }

  updateAccountMeta(id: string, patch: { alias?: string; pinned?: boolean; sortOrder?: number }): AiQuotaSnapshot {
    const row = this.qStore.findAccount(id);
    if (row) {
      this.qStore.upsertAccount({
        ...row,
        alias: patch.alias !== undefined ? patch.alias.trim().slice(0, 24) : row.alias,
        pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : row.pinned,
        sortOrder: patch.sortOrder !== undefined ? Number(patch.sortOrder) : row.sortOrder
      });
      this.host.onChanged();
    }
    return this.getSnapshot();
  }

  removeAccount(id: string): AiQuotaSnapshot {
    const row = this.qStore.findAccount(id);
    const key = row ? row.accountKey : id.trim().toLowerCase();
    this.qStore.deleteAccount(key);
    if (!row || row.provider === 'antigravity') this.vault.unbind(row?.email || key);
    this.accountErrors.delete(key);
    this.host.onChanged();
    return this.getSnapshot();
  }

  bindManualCred(email: string, rawJson: string): AiQuotaSnapshot {
    const entry = this.vault.bind(email, rawJson);
    const target = entry.email || email.trim().toLowerCase();
    const existing = this.qStore.findAccount(target);
    if (!existing && target) {
      this.qStore.upsertAccount({
        accountKey: target, provider: 'antigravity', email: target, alias: '', pinned: false,
        sortOrder: this.qStore.listAccounts().length, tier: 'UNKNOWN', tierLabel: 'Standard',
        pools: [], source: 'snapshot', lastSyncedAt: 0
      });
    }
    this.accountErrors.delete(target);
    this.host.onChanged();
    return this.getSnapshot();
  }

  unbindManualCred(email: string): AiQuotaSnapshot {
    this.vault.unbind(email.trim().toLowerCase());
    this.host.onChanged();
    return this.getSnapshot();
  }

  async bindCodexApiKey(apiKey: string, providerKey?: string): Promise<AiQuotaSnapshot> {
    this.codexApi.bindApiKey(apiKey, providerKey);
    await this.codexApi.refresh(this.host.getConfig(), true, this.host.getProxyPort());
    this.host.onChanged();
    return this.getSnapshot();
  }

  unbindCodexApiKey(providerKey?: string): AiQuotaSnapshot {
    this.codexApi.unbindApiKey(providerKey);
    this.host.onChanged();
    return this.getSnapshot();
  }

  probeCodexApiFingerprint(req: import('../../shared/types').FingerprintProbeRequest) {
    return this.codexApi.probeFingerprint(this.host.getConfig(), req, this.host.getProxyPort());
  }

  async manualRefreshAccount(email: string): Promise<AiQuotaSnapshot> {
    if (!this.host.getConfig().quotaManualRefreshEnabled) {
      throw new Error('请先在额度设置中显式开启“单号手动刷新”高级开关');
    }
    const target = email.trim().toLowerCase();
    try {
      const res = await manualRefreshWithVault(this.vault, target, this.host.getProxyPort());
      const existing = this.qStore.findAccount(target);
      if (existing) this.recordDelta(existing.accountKey, existing.pools, res.pools);
      this.qStore.upsertAccount({
        accountKey: existing?.accountKey || target, provider: 'antigravity',
        email: target, alias: existing?.alias || '', pinned: existing?.pinned ?? false,
        sortOrder: existing?.sortOrder ?? this.qStore.listAccounts().length,
        tier: res.identity.tier !== 'UNKNOWN' ? res.identity.tier : (existing?.tier || 'UNKNOWN'),
        tierLabel: res.identity.tier !== 'UNKNOWN' ? res.identity.tierLabel : (existing?.tierLabel || 'Standard'),
        pools: res.pools, source: 'manual', lastSyncedAt: Date.now()
      });
      this.accountErrors.delete(target);
    } catch (e: any) {
      this.accountErrors.set(target, e?.message || '手动刷新失败');
      throw e;
    } finally {
      this.host.onChanged();
    }
    return this.getSnapshot();
  }

  getSnapshot(): AiQuotaSnapshot {
    const now = Date.now();
    const detSet = new Set<AiProvider>(this.detectedApps);
    const providers: AiProviderStatus[] = [];
    if (detSet.has('antigravity')) {
      providers.push({ provider: 'antigravity', label: 'Antigravity', shortLabel: 'AGY', installed: true, connected: this.desktopConnected, activeEmail: this.activeEmail, lastCheckedAt: this.lastCheckedAt, lastError: this.lastError });
    }
    if (detSet.has('codex')) {
      providers.push({ provider: 'codex', label: 'Codex (GPT)', shortLabel: 'GPT', installed: true, connected: this.codexConnected, activeEmail: this.codexActiveEmail, lastCheckedAt: this.codexLastCheckedAt, lastError: this.codexLastError });
    }
    const rows = this.qStore.listAccounts().filter(r => detSet.has(r.provider));
    const accounts: AiAccountQuota[] = rows.map(r => {
      const isCodex = r.provider === 'codex';
      const isActive = isCodex
        ? Boolean(this.codexActiveEmail && r.email === this.codexActiveEmail && this.codexConnected)
        : Boolean(this.activeEmail && r.email === this.activeEmail && this.desktopConnected);
      const pools = applyEstimatedResets(r.pools, isActive, now);
      const forecast = isCodex ? null : computeQuotaForecast(pools, readAccountTelemetry(r.email, isActive), this.loadCalib(r.email));
      const codexBn = isCodex ? pickCodexBottleneck(pools) : null;
      return {
        accountKey: r.accountKey, provider: r.provider, email: r.email, alias: r.alias, pinned: r.pinned, sortOrder: r.sortOrder,
        tier: r.tier, tierLabel: r.tierLabel, workspaceName: r.workspaceName || null, credits: r.credits || null, isActive,
        source: (isActive ? 'local' : r.source === 'manual' ? 'manual' : 'snapshot') as AiAccountQuota['source'],
        pools, forecast, tightestRemainingPct: computeTightestPct(pools),
        primaryBottleneckPct: isCodex ? (codexBn?.pct ?? null) : (forecast?.bottleneckPct ?? null),
        primaryBottleneckLabel: isCodex ? (codexBn?.label ?? null) : (forecast?.bottleneckWindow === 'weekly' ? '周' : forecast?.bottleneckWindow === '5h' ? '5h' : null),
        geminiBottleneckPct: forecast?.bottleneckPct ?? null,
        geminiBottleneckWindow: forecast?.bottleneckWindow ?? null,
        lastSyncedAt: r.lastSyncedAt, manualCredBound: !isCodex && this.vault.has(r.email),
        lastError: this.accountErrors.get(r.accountKey) || null,
        daily7d: this.qStore.getDaily7d(r.accountKey, 7)
      };
    }).sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(b.isActive) - Number(a.isActive) || a.sortOrder - b.sortOrder || b.lastSyncedAt - a.lastSyncedAt);

    return {
      detectedApps: [...this.detectedApps], providers,
      desktopConnected: this.desktopConnected || this.codexConnected,
      activeEmail: this.activeEmail || this.codexActiveEmail,
      syncing: this.syncing,
      lastCheckedAt: Math.max(this.lastCheckedAt || 0, this.codexLastCheckedAt || 0) || null,
      lastError: this.lastError || this.codexLastError,
      accounts,
      codexApi: this.host.getConfig().codexApiVisible ? this.codexApi.getSnapshot(this.host.getConfig()) : null
    };
  }
}
