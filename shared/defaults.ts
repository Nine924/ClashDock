import type { AiProvider, MonitorConfig } from './types';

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
  showCapsuleQuotaBadge: true,
  quotaVisibleProviders: {},
  quotaCapsuleProviders: {},
  quotaVisiblePools: {},
  quotaLowThresholdPct: 20,
  quotaNotifyReset: true,
  quotaPrivacyMask: false,
  quotaManualRefreshEnabled: false,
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

export function sanitizeConfig(cfg: MonitorConfig): MonitorConfig {
  return {
    ...cfg,
    customSubUrl: cfg.customSubUrl ? '***configured***' : '',
    customApiSecret: cfg.customApiSecret ? '***' : ''
  };
}
