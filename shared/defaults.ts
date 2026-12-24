import type { AiProvider, CapsuleItemsConfig, MonitorConfig } from './types';

export const DEFAULT_CAPSULE_ITEMS: CapsuleItemsConfig = {
  proxyDot: true,
  balance: true,
  todayCost: true,
  speed: true,
  region: true,
  price: true,
  delay: true,
  syncBtn: true,
  codexApi: true
};

export const DAEMON_PORT = 17890;
export const DAEMON_URL = `http://127.0.0.1:${DAEMON_PORT}`;

export const DEFAULT_CONFIG: MonitorConfig = {
  billingMode: 'per_node_cny',
  packagePriceCny: 0,
  flatPricePerGb: 0.25,
  defaultPricePerGb: 0.28,
  highPriceThresholdCny: 0.30,
  lowBalanceCny: 5,
  dailyBudgetCny: 5,
  rechargeUrl: '',
  syncIntervalMin: 10,
  customSubUrl: '',
  customApiUrl: '',
  customApiSecret: '',
  customKernelPath: '',
  nodePriceOverrides: {},
  alwaysOnTop: true,
  capsuleAlwaysOnTop: true,
  panelAlwaysOnTop: false,
  pinToDesktop: false,
  clickThrough: false,
  theme: 'dark',
  mcpThemeMode: 'smart_yield',
  glassStyle: 'liquid',
  glassOpacity: 0.74,
  glintStrength: 0.25,
  autoStart: false,
  autoStartCore: true,
  autoEnableProxyOnStart: true,
  autoSelectNodeOnStart: true,
  autoRecoverOnTimeout: true,
  autoUpdateOnSingleTimeout: true,
  preferHighPurityIp: true,
  defaultNode: '',
  lockRegion: '',
  regionOrder: [],
  notificationsEnabled: true,
  widgetPos: null,
  panelSize: null,
  dynamicIsland: false,
  autoHideTop: false,
  preferredDisplayId: null,
  capsuleScale: 1,
  capsuleItems: { ...DEFAULT_CAPSULE_ITEMS },
  showCapsuleQuotaBadge: true,
  quotaVisibleProviders: {},
  quotaCapsuleProviders: {},
  quotaVisiblePools: {},
  quotaLowThresholdPct: 20,
  quotaNotifyReset: true,
  quotaPrivacyMask: false,
  quotaManualRefreshEnabled: false,
  codexApiVisible: false,
  codexApiRemoteBalanceEnabled: false,
  codexApiCurrency: 'cny',
  codexApiGroup: '',
  codexApiGroupRatio: null,
  codexApiCnyRate: 0,
  codexApiDailyBudgetCny: 0,
  codexApiLowBalanceUsd: 2,
  codexApiScope: 'provider_only',
  codexApiDisplayUnit: 'cny',
  codexApiActiveProvider: '',
  codexApiProfiles: {},
  codexApiCustomProviders: [],
  codexApiHiddenProviders: [],
  codexApiDshProvider: '',
  lastSeenVersion: ''
};

export function isQuotaProviderVisible(cfg: MonitorConfig, p: AiProvider): boolean {
  return cfg.quotaVisibleProviders?.[p] !== false;
}

export function isQuotaCapsuleProviderVisible(cfg: MonitorConfig, p: AiProvider): boolean {
  return (cfg.showCapsuleQuotaBadge ?? true) && isQuotaProviderVisible(cfg, p) && cfg.quotaCapsuleProviders?.[p] !== false;
}

export function isQuotaPoolVisible(cfg: MonitorConfig, poolKey: string): boolean {
  return cfg.quotaVisiblePools?.[poolKey] !== false;
}

export function resolveCapsuleItems(cfg?: Partial<MonitorConfig> | null): CapsuleItemsConfig {
  return { ...DEFAULT_CAPSULE_ITEMS, ...(cfg?.capsuleItems || {}) };
}

export function estimateCapsuleBaseW(cfg: MonitorConfig, visibleQuotaBadges: number, showCodexApi = false): number {
  const it = resolveCapsuleItems(cfg);
  const qCount = (cfg.showCapsuleQuotaBadge ?? true) ? Math.max(0, Math.min(2, visibleQuotaBadges)) : 0;
  const apiOn = showCodexApi && it.codexApi;
  const hasLeft = it.proxyDot || it.balance || cfg.theme === 'asuka';
  const hasRight = it.todayCost || it.speed || it.region || it.price || it.delay || qCount > 0 || apiOn;
  let w = 56;
  if (it.proxyDot) w += 20;
  if (cfg.theme === 'asuka') w += 24;
  if (it.balance) w += 70;
  if (hasLeft && hasRight) w += 12;
  if (it.todayCost) w += 66;
  if (it.speed) w += 66;
  if (it.region) w += 66;
  if (it.price) w += 68;
  if (it.delay) w += 54;
  if (qCount > 0) w += qCount * 68;
  if (apiOn) w += 82;
  if (it.syncBtn) w += 34;
  return Math.max(82, w);
}

export function sanitizeConfig(cfg: MonitorConfig): MonitorConfig {
  return {
    ...cfg,
    customSubUrl: cfg.customSubUrl ? '***configured***' : '',
    customApiSecret: cfg.customApiSecret ? '***' : ''
  };
}
