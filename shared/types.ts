export type BillingMode = 'per_node_cny' | 'package_quota' | 'flat_rate';
export type ProxyMode = 'rule' | 'global' | 'direct';
export type CoreMode = 'verge' | 'standalone' | 'offline';
export type McpThemeMode = 'smart_yield' | 'follow_desktop' | 'host_only';

export interface CapsuleItemsConfig {
  proxyDot: boolean;
  balance: boolean;
  todayCost: boolean;
  speed: boolean;
  region: boolean;
  price: boolean;
  delay: boolean;
  syncBtn: boolean;
  codexApi: boolean;
}

export interface DisplayOption {
  id: number;
  label: string;
  primary: boolean;
  width: number;
  height: number;
}

export interface ProfileSummary {
  uid: string;
  name: string;
  updatedAt: number | null;
  isCurrent: boolean;
}

export interface ConnectionItem {
  id: string;
  host: string;
  process: string;
  rule: string;
  chain: string;
  isDirect: boolean;
  upload: number;
  download: number;
  start: string;
}

export interface RuleItem {
  type: string;
  payload: string;
  proxy: string;
}

export interface NodePriceInfo {
  name: string;
  pricePerGb: number;
  multiplier: number;
  isOverride: boolean;
  isHighPrice: boolean;
  delayMs?: number | null;
  exitIp?: string | null;
  purityScore?: number | null;
  purityLabel?: string | null;
  usedBefore?: boolean;
}

export interface DayDetailResp {
  date: string;
  row: DailyLedgerRow | null;
  nodes: NodeUsageStat[];
}

export interface NodeUsageStat {
  node: string;
  pricePerGb: number;
  uploadBytes: number;
  downloadBytes: number;
  totalBytes: number;
  costCny: number;
}

export interface DailyLedgerRow {
  date: string;
  uploadBytes: number;
  downloadBytes: number;
  totalBytes: number;
  costCny: number;
  endBalanceCny: number | null;
}

export interface AlertItem {
  id: string;
  level: 'info' | 'warn' | 'danger';
  title: string;
  message: string;
  timestamp: number;
}

export interface MonitorConfig {
  billingMode: BillingMode;
  packagePriceCny: number;
  flatPricePerGb: number;
  defaultPricePerGb: number;
  highPriceThresholdCny: number;
  lowBalanceCny: number;
  dailyBudgetCny: number;
  rechargeUrl: string;
  syncIntervalMin: number;
  customSubUrl: string;
  customApiUrl: string;
  customApiSecret: string;
  customKernelPath: string;
  nodePriceOverrides: Record<string, number>;
  alwaysOnTop: boolean;
  capsuleAlwaysOnTop: boolean;
  panelAlwaysOnTop: boolean;
  pinToDesktop: boolean;
  clickThrough: boolean;
  theme: 'dark' | 'light' | 'asuka' | 'auto';
  mcpThemeMode: McpThemeMode;
  glassStyle: 'liquid' | 'frosted';
  glassOpacity: number;
  glintStrength: number;
  autoStart: boolean;
  autoStartCore: boolean;
  autoEnableProxyOnStart: boolean;
  autoSelectNodeOnStart: boolean;
  autoRecoverOnTimeout: boolean;
  autoUpdateOnSingleTimeout: boolean;
  preferHighPurityIp: boolean;
  defaultNode: string;
  lockRegion: string;
  regionOrder: string[];
  notificationsEnabled: boolean;
  widgetPos: { x: number; y: number } | null;
  panelSize: { w: number; h: number } | null;
  dynamicIsland: boolean;
  autoHideTop: boolean;
  preferredDisplayId: number | null;
  capsuleScale: number;
  capsuleItems: CapsuleItemsConfig;
  showCapsuleQuotaBadge: boolean;
  quotaVisibleProviders: Partial<Record<AiProvider, boolean>>;
  quotaCapsuleProviders: Partial<Record<AiProvider, boolean>>;
  quotaVisiblePools: Record<string, boolean>;
  quotaLowThresholdPct: number;
  quotaNotifyReset: boolean;
  quotaPrivacyMask: boolean;
  quotaManualRefreshEnabled: boolean;
  codexApiVisible: boolean;
  codexApiRemoteBalanceEnabled: boolean;
  codexApiCurrency: 'cny' | 'usd' | 'both';
  codexApiGroup: string;
  codexApiGroupRatio: number | null;
  codexApiCnyRate: number;
  codexApiDailyBudgetCny: number;
  codexApiLowBalanceUsd: number;
  codexApiScope: CodexApiScope;
  codexApiDisplayUnit?: ApiDisplayUnit;
  codexApiActiveProvider?: string;
  codexApiProfiles?: Record<string, ApiProviderSettings>;
  codexApiCustomProviders?: CustomApiProviderConfig[];
  codexApiHiddenProviders?: string[];
  codexApiDshProvider?: string;
  lastSeenVersion: string;
}

export type ReleaseChangeTag = 'feat' | 'fix' | 'perf' | 'ui';

export interface ReleaseChangeItem {
  tag: ReleaseChangeTag;
  title: string;
  desc: string;
}

export interface ReleaseNote {
  version: string;
  date: string;
  headline: string;
  summary?: string;
  url: string;
  downloadUrl?: string;
  isRemoteOnly?: boolean;
  items: ReleaseChangeItem[];
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  checking: boolean;
  checkedAt: number | null;
  error: string | null;
  releasesUrl: string;
  releases: ReleaseNote[];
}

export type AiProvider = 'antigravity' | 'codex';

export interface AiProviderStatus {
  provider: AiProvider;
  label: string;
  shortLabel: string;
  installed: boolean;
  connected: boolean;
  activeEmail: string | null;
  lastCheckedAt: number | null;
  lastError: string | null;
}

export interface AiQuotaBucket {
  window: '5h' | 'weekly';
  windowMinutes?: number | null;
  remainingPct: number;
  usedPct: number;
  resetAt: number | null;
  resetTimeIso: string | null;
  estimatedReset: boolean;
  label?: string;
}

export interface AiQuotaPool {
  poolKey: string;
  poolLabel: string;
  fiveHour: AiQuotaBucket | null;
  weekly: AiQuotaBucket | null;
}

export interface AiQuotaDailyStat {
  date: string;
  consumedPct: number;
  samples: number;
}

export interface AiQuotaForecast {
  bottleneckWindow: '5h' | 'weekly' | null;
  bottleneckPct: number | null;
  cap5hEqM: number;
  capWeeklyEqM: number;
  remainingEqM: number | null;
  remainingRawM: number | null;
  recentHitRate: number;
  recentThinkingShare: number;
  recentOutputRatio: number;
  recentRawM: number;
  recentEqM: number;
  calibrationSamples: number;
}

export interface AiAccountQuota {
  accountKey: string;
  provider: AiProvider;
  email: string;
  alias: string;
  pinned: boolean;
  sortOrder: number;
  tier: 'ULTRA' | 'PRO' | 'PLUS' | 'TEAM' | 'ENTERPRISE' | 'GO' | 'EDU' | 'FREE' | 'UNKNOWN';
  tierLabel: string;
  workspaceName?: string | null;
  credits?: { hasCredits: boolean; unlimited: boolean; balance: string | null } | null;
  isActive: boolean;
  source: 'local' | 'snapshot' | 'manual';
  pools: AiQuotaPool[];
  forecast: AiQuotaForecast | null;
  tightestRemainingPct: number | null;
  primaryBottleneckPct: number | null;
  primaryBottleneckLabel: string | null;
  geminiBottleneckPct: number | null;
  geminiBottleneckWindow: '5h' | 'weekly' | null;
  lastSyncedAt: number;
  manualCredBound: boolean;
  lastError: string | null;
  daily7d: AiQuotaDailyStat[];
}

export type ApiClientSource = 'codex' | 'dsh' | 'claude' | 'opencode';
export type CodexApiScope = 'provider_only' | 'dsh_only' | 'codex_only' | 'all_sessions';
export type ApiDisplayUnit = 'cny' | 'site';

export interface CustomApiProviderConfig {
  key: string;
  name: string;
  baseUrl: string;
  matchIds?: string[];
}

export interface ApiProviderSettings {
  enabled?: boolean;
  group?: string;
  groupRatio?: number | null;
  cnyRate?: number;
  remoteBalanceEnabled?: boolean;
}

export interface CodexApiSourceStat {
  id: ApiClientSource;
  label: string;
  shortLabel: string;
  configured: boolean;
  providerId: string;
  providerName: string;
  todayRequests: number;
  todayTokens: number;
  todayCostUsd: number;
  todayCostCny?: number;
  monthCostUsd: number;
  monthCostCny?: number;
  totalRequests: number;
  totalTokens: number;
  totalCostUsd: number;
  totalCostCny?: number;
}

export interface ApiProviderSummary {
  key: string;
  name: string;
  origin: string;
  baseUrl: string;
  siteUrl: string;
  activeModel: string;
  clients: ApiClientSource[];
  codexProviderIds: string[];
  dshProviderIds: string[];
  enabled: boolean;
  isManual?: boolean;
  pricingSyncedAt: number | null;
  pricingCount: number;
  siteType?: 'newapi' | 'sub2api' | 'unknown';
  pricingNote?: string | null;
  siteCnyRate: number;
  effectiveCnyRate: number;
  availableGroups: CodexApiGroupOption[];
  effectiveGroup: string;
  effectiveGroupRatio: number;
  autoGroupMode: boolean;
  envKeyName: string;
  keySource: 'none' | 'env' | 'auth' | 'vault';
  hasApiKey: boolean;
  remoteBalanceEnabled: boolean;
  officialBalanceUsd: number | null;
  officialBalanceCny: number | null;
  officialTotalUsd: number | null;
  officialTotalCny: number | null;
  officialUsedUsd: number | null;
  officialUsedCny: number | null;
  estimatedBalanceUsd: number | null;
  estimatedBalanceCny: number | null;
  balanceSyncedAt: number | null;
  balanceError: string | null;
  todayCostUsd: number;
  todayCostCny: number;
  todayTokens: number;
  todayRequests: number;
  monthCostUsd: number;
  monthCostCny: number;
  totalCostUsd: number;
  totalCostCny: number;
  totalTokens: number;
  totalRequests: number;
  lastTurnAt: number | null;
}

export interface DshProviderOption {
  id: string;
  displayName: string;
  origin: string;
  matched: boolean;
}

export interface CodexApiModelStat {
  model: string;
  requests: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  costUsd: number;
  costCny?: number;
  providerKey?: string;
  providerName?: string;
  sources?: ApiClientSource[];
  effectiveRatio?: number;
  fpStatus?: 'pass' | 'warn' | 'fail';
  fpNotes?: string[];
}

export type FingerprintVerdict = 'pass' | 'warn' | 'fail';

export interface FingerprintCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail' | 'info';
  summary: string;
  detail?: string;
}

export interface PassiveFingerprintSummary {
  verdict: FingerprintVerdict;
  checkedModels: number;
  mismatchCount: number;
  zeroCacheModels: string[];
  zeroReasoningModels: string[];
  notes: string[];
}

export interface FingerprintProbeRequest {
  providerKey?: string;
  model: string;
  mode: 'quick' | 'deep';
  tempApiKey?: string;
}

export interface FingerprintProbeResult {
  testedAt: number;
  providerKey: string;
  providerName: string;
  endpointUsed: string;
  requestedModel: string;
  returnedModel: string | null;
  claimedFamily: string;
  mode: 'quick' | 'deep';
  verdict: FingerprintVerdict;
  headline: string;
  latencyMs: number;
  tps: number | null;
  estTokens: number;
  checks: FingerprintCheckItem[];
  error?: string | null;
}

export interface CodexApiDailyStat {
  date: string;
  requests: number;
  totalTokens: number;
  costUsd: number;
  costCny?: number;
}

export interface CodexApiGroupOption {
  name: string;
  ratio: number;
  desc?: string;
}

export interface CodexApiSnapshot {
  configured: boolean;
  providerId: string;
  providerName: string;
  baseUrl: string;
  siteUrl: string;
  activeModel: string;
  envKeyName: string;
  keySource: 'none' | 'env' | 'auth' | 'vault';
  hasApiKey: boolean;
  remoteBalanceEnabled: boolean;
  displayUnit: ApiDisplayUnit;
  activeProviderKey: string;
  providers: ApiProviderSummary[];
  hiddenProviders?: Array<{ key: string; name: string; origin: string }>;
  siteCnyRate: number;
  effectiveCnyRate: number;
  officialBalanceUsd: number | null;
  officialBalanceCny: number | null;
  officialTotalUsd: number | null;
  officialTotalCny: number | null;
  officialUsedUsd: number | null;
  officialUsedCny: number | null;
  estimatedBalanceUsd: number | null;
  estimatedBalanceCny: number | null;
  balanceSyncedAt: number | null;
  balanceError: string | null;
  pricingSyncedAt: number | null;
  pricingCount: number;
  siteType?: 'newapi' | 'sub2api' | 'unknown';
  pricingNote?: string | null;
  availableGroups: CodexApiGroupOption[];
  effectiveGroup: string;
  effectiveGroupRatio: number;
  scope: CodexApiScope;
  todayCostUsd: number;
  todayCostCny: number;
  todayTokens: number;
  todayRequests: number;
  monthCostUsd: number;
  monthCostCny: number;
  monthTokens: number;
  totalCostUsd: number;
  totalCostCny: number;
  totalTokens: number;
  totalRequests: number;
  cacheHitRate: number;
  reasoningShare: number;
  daily7d: CodexApiDailyStat[];
  modelBreakdown: CodexApiModelStat[];
  sources?: CodexApiSourceStat[];
  dshProviders?: DshProviderOption[];
  autoGroupMode?: boolean;
  passiveFingerprint?: PassiveFingerprintSummary;
  lastTurnAt: number | null;
  lastError: string | null;
}

export interface AiQuotaSnapshot {
  detectedApps: AiProvider[];
  providers: AiProviderStatus[];
  desktopConnected: boolean;
  activeEmail: string | null;
  syncing: boolean;
  lastCheckedAt: number | null;
  lastError: string | null;
  accounts: AiAccountQuota[];
  codexApi?: CodexApiSnapshot | null;
}

export interface MonitorSnapshot {
  timestamp: number;
  connected: boolean;
  coreMode: CoreMode;
  kernelError?: string | null;
  detectedHostThemePlugin: string | null;
  clashVersion: string;
  systemProxyEnabled: boolean;
  proxyMode: ProxyMode;
  allowLan: boolean;
  ipv6: boolean;
  mixedPort: number;
  testingDelays: boolean;
  updatingNodes: boolean;
  probingPurity: boolean;
  currentExitIp: string | null;
  currentPurityScore: number | null;
  currentPurityDetail: string;
  activeProfileUid: string;
  profiles: ProfileSummary[];
  profileName: string;
  accountStatus: string;
  officialBalanceCny: number | null;
  estimatedBalanceCny: number | null;
  sinceSyncDeductedCny: number;
  officialSyncedAt: number | null;
  syncing: boolean;
  lastSyncError: string | null;
  subUploadBytes: number;
  subDownloadBytes: number;
  subTotalBytes: number;
  subExpireTs: number | null;
  currentGroup: string;
  currentNode: string;
  currentPricePerGb: number;
  currentNodeDelayMs: number | null;
  isHighPriceNode: boolean;
  proxyDownBps: number;
  proxyUpBps: number;
  directDownBps: number;
  directUpBps: number;
  activeProxyConns: number;
  todayBytes: number;
  todayCostCny: number;
  monthBytes: number;
  monthCostCny: number;
  speedHistory: number[];
  nodeBreakdown: NodeUsageStat[];
  allNodes: NodePriceInfo[];
  dailyHistory: DailyLedgerRow[];
  alerts: AlertItem[];
  aiQuota: AiQuotaSnapshot;
  config: MonitorConfig;
}
