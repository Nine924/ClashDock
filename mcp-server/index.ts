import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { BillingMeterEngine } from '../core/meter';
import { LedgerStore } from '../core/store';
import { DAEMON_URL, isQuotaProviderVisible } from '../shared/defaults';
import type { MonitorConfig, MonitorSnapshot } from '../shared/types';

const APP_URI = 'ui://vpn-billing/app.html';
const MIME = 'text/html;profile=mcp-app';

let localStore: LedgerStore | null = null;
let localEngine: BillingMeterEngine | null = null;

async function stopLocalEngineIfRunning(): Promise<void> {
  if (!localEngine) return;
  try { localEngine.stop(); } catch { /* ignore */ }
  try { localStore?.close(); } catch { /* ignore */ }
  localEngine = null;
  localStore = null;
}

async function ensureLocalEngine(): Promise<BillingMeterEngine> {
  if (localEngine) return localEngine;
  localStore = new LedgerStore();
  await localStore.init();
  localEngine = new BillingMeterEngine(localStore);
  localEngine.start();
  await new Promise(r => setTimeout(r, 450));
  return localEngine;
}

async function callDaemonJson<T>(endpoint: string, method = 'GET', body?: unknown): Promise<T | null> {
  const ctrl = new AbortController();
  const slow = /update|delay|smart|probe|sync|import|switch/i.test(endpoint);
  const t = setTimeout(() => ctrl.abort(), slow ? 18000 : 4000);
  try {
    const res = await fetch(`${DAEMON_URL}${endpoint}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal
    });
    if (!res.ok) return null;
    if (localEngine) void stopLocalEngineIfRunning();
    return (await res.json()) as T;
  } catch { return null; }
  finally { clearTimeout(t); }
}
const callDaemon = (ep: string, m = 'GET', b?: unknown) => callDaemonJson<MonitorSnapshot>(ep, m, b);

async function getSnap(): Promise<MonitorSnapshot> {
  return (await callDaemon('/api/snapshot')) ?? (await ensureLocalEngine()).getSnapshot(true);
}
async function syncSnap(): Promise<MonitorSnapshot> {
  return (await callDaemon('/api/sync', 'POST')) ?? (await (await ensureLocalEngine()).syncOfficial());
}
async function updateCfg(patch: Partial<MonitorConfig>): Promise<MonitorSnapshot> {
  return (await callDaemon('/api/config', 'POST', patch)) ?? (await ensureLocalEngine()).updateConfig(patch);
}
async function selectNodeSnap(node: string): Promise<MonitorSnapshot> {
  return (await callDaemon('/api/select-node', 'POST', { node })) ?? (await (await ensureLocalEngine()).selectNode(node));
}
async function toggleProxySnap(enabled?: boolean): Promise<MonitorSnapshot> {
  return (await callDaemon('/api/toggle-proxy', 'POST', { enabled })) ?? (await (await ensureLocalEngine()).toggleSystemProxy(enabled));
}
async function setModeSnap(mode: 'rule' | 'global' | 'direct'): Promise<MonitorSnapshot> {
  return (await callDaemon('/api/mode', 'POST', { mode })) ?? (await (await ensureLocalEngine()).setProxyMode(mode));
}
async function testDelaysSnap(): Promise<MonitorSnapshot> {
  return (await callDaemon('/api/test-delays', 'POST')) ?? (await (await ensureLocalEngine()).testNodeDelays());
}
async function pingCurrentSnap(): Promise<MonitorSnapshot> {
  return (await callDaemon('/api/ping-current', 'POST')) ?? (await (await ensureLocalEngine()).pingCurrentNode(true));
}
async function updateNodesSnap(): Promise<MonitorSnapshot> {
  return (await callDaemon('/api/update-nodes', 'POST')) ?? (await (await ensureLocalEngine()).updateNodesFromSubscription());
}
async function getHistoryRows(days = 90) {
  return (await callDaemonJson<any[]>(`/api/history?days=${days}`)) ?? (await ensureLocalEngine()).getHistory(days);
}
async function getDayDetailObj(date: string) {
  return (await callDaemonJson<any>(`/api/day?date=${encodeURIComponent(date)}`)) ?? (await ensureLocalEngine()).getDayDetail(date);
}

function summarizeQuota(s: MonitorSnapshot): string {
  const q = s.aiQuota;
  const visibleAccounts = (q?.accounts || []).filter(a => isQuotaProviderVisible(s.config, a.provider));
  if (!q || !visibleAccounts.length) {
    const names = (q?.providers || []).filter(p => isQuotaProviderVisible(s.config, p.provider)).map(p => p.label).join(' / ');
    return names ? `本机已检测 ${names}，暂未采集到配额数据。` : '当前未开启任何 AI 软件的额度显示或本机未安装对应软件。';
  }
  const fmtReset = (ms: number | null) => {
    if (!ms) return '';
    const diff = ms - Date.now();
    if (diff <= 0) return '预计已重置';
    const h = Math.floor(diff / 3600_000);
    const m = Math.floor((diff % 3600_000) / 60_000);
    return h >= 24 ? `${Math.floor(h / 24)}天${h % 24}时后重置` : h > 0 ? `${h}时${m}分后重置` : `${Math.max(1, m)}分后重置`;
  };
  return visibleAccounts.map(a => {
    const provTag = a.provider === 'codex' ? '[Codex]' : '[AGY]';
    const tag = a.isActive ? '[在线]' : '[快照]';
    const name = a.alias ? `${a.alias} (${a.email})` : a.email;
    const parts = a.pools.map(p => {
      const f = p.fiveHour ? `${p.fiveHour.label || '5h'}:${p.fiveHour.estimatedReset ? '预计重置' : `${Math.round(p.fiveHour.remainingPct)}%`}${p.fiveHour.resetAt ? `(${fmtReset(p.fiveHour.resetAt)})` : ''}` : '';
      const w = p.weekly ? `${p.weekly.label || '周'}:${p.weekly.estimatedReset ? '预计重置' : `${Math.round(p.weekly.remainingPct)}%`}${p.weekly.resetAt ? `(${fmtReset(p.weekly.resetAt)})` : ''}` : '';
      return `${p.poolLabel}[${[f, w].filter(Boolean).join(' / ')}]`;
    });
    return `${provTag}${tag} ${name} · ${a.tierLabel}: ${parts.join(' | ') || '无池数据'}`;
  }).join('\n');
}

function summarize(s: MonitorSnapshot): string {
  const bal = s.estimatedBalanceCny !== null ? `¥${s.estimatedBalanceCny.toFixed(2)}` : '未知';
  const estGb = s.estimatedBalanceCny !== null && s.currentPricePerGb > 0
    ? `${(s.estimatedBalanceCny / s.currentPricePerGb).toFixed(1)} GB`
    : '--';
  const delayStr = s.currentNodeDelayMs === -1 ? '超时' : s.currentNodeDelayMs ? `${s.currentNodeDelayMs}ms` : '未测';
  const coreStr = s.coreMode === 'standalone' ? '独立内核' : s.coreMode === 'verge' ? '联动 Verge' : '离线';
  return [
    `订阅：${s.profileName}（${coreStr} ${s.clashVersion}｜代理${s.systemProxyEnabled ? '已开' : '已关'}｜模式 ${s.proxyMode}）`,
    `实时预估余额：${bal}（按当前节点约可用 ${estGb}）`,
    `当前节点：${s.currentNode || '未选择'}（¥${s.currentPricePerGb.toFixed(2)}/GB · 延迟 ${delayStr}）`,
    `今日已花：¥${s.todayCostCny.toFixed(3)}（${(s.todayBytes / 1024 ** 2).toFixed(1)} MB）｜本月累计：¥${s.monthCostCny.toFixed(2)}`
  ].join('\n');
}

function readAppHtml(): string {
  const candidates = [
    process.env.VPN_MONITOR_HTML || '',
    path.resolve(__dirname, '../mcp-ui/mcp.html'),
    path.resolve(process.cwd(), 'dist/mcp-ui/mcp.html')
  ];
  const file = candidates.find(p => p && fs.existsSync(p));
  if (!file) return '<html><body>UI bundle missing. Run npm run build.</body></html>';
  return fs.readFileSync(file, 'utf8');
}

const server = new McpServer({ name: 'vpn-billing-monitor', version: '2.3.3' });

server.registerResource(
  'vpn-billing-ui',
  APP_URI,
  { mimeType: MIME, _meta: { ui: { prefersBorder: false } } },
  async () => ({
    contents: [{ uri: APP_URI, mimeType: MIME, text: readAppHtml(), _meta: { ui: { prefersBorder: false } } }]
  })
);

const PANE_META = {
  ui: { resourceUri: APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'ClashDock' },
      { type: 'global', title: 'ClashDock' }
    ]
  }
};
const APP_ONLY = { ui: { visibility: ['app'] } };

server.registerTool(
  'open_vpn_monitor',
  { title: '打开 VPN 实时计费监控', description: '在 Antigravity 侧边栏打开实时 VPN 余额与逐节点计费面板', _meta: PANE_META },
  async () => {
    const snap = await getSnap();
    return { content: [{ type: 'text', text: summarize(snap) }], structuredContent: snap as any };
  }
);

server.registerTool(
  'open_ai_quota',
  { title: '打开 AI 额度监控面板', description: '在 Antigravity 侧边栏直接打开多账号 Antigravity / Gemini 额度视图', _meta: PANE_META },
  async () => {
    const snap = await getSnap();
    return { content: [{ type: 'text', text: summarizeQuota(snap) }], structuredContent: { ...snap, initialView: 'quota' } as any };
  }
);

server.registerTool(
  'get_ai_quota_summary',
  { title: '查询 Antigravity 多账号额度摘要', description: '返回所有已归档 Antigravity 账号的 5h/7d Gemini 与 Claude 配额余量及重置倒计时' },
  async () => ({ content: [{ type: 'text', text: summarizeQuota(await getSnap()) }] })
);

server.registerTool(
  'get_vpn_billing_summary',
  { title: '查询 VPN 余额与花费', description: '返回当前脱敏后的 VPN 余额、今日花费与当前节点单价' },
  async () => ({ content: [{ type: 'text', text: summarize(await getSnap()) }] })
);

server.registerTool(
  'sync_vpn_balance',
  { title: '同步 VPN 官方余额', description: '向订阅源拉取最新官方余额并返回更新结果' },
  async () => ({ content: [{ type: 'text', text: summarize(await syncSnap()) }] })
);

server.registerTool(
  'toggle_vpn_proxy',
  { title: '开关系统代理（梯子）', description: '开启或关闭 Windows 系统代理并同步至 Clash Verge', inputSchema: { enabled: z.boolean().optional() } },
  async ({ enabled }) => ({ content: [{ type: 'text', text: summarize(await toggleProxySnap(enabled)) }] })
);

server.registerTool(
  'switch_vpn_node',
  { title: '切换代理节点或模式', description: '切换当前代理节点名称或切换 rule/global/direct 代理模式', inputSchema: { node: z.string().optional(), mode: z.enum(['rule', 'global', 'direct']).optional() } },
  async ({ node, mode }) => {
    let s = await getSnap();
    if (mode) s = await setModeSnap(mode);
    if (node) s = await selectNodeSnap(node);
    return { content: [{ type: 'text', text: summarize(s) }] };
  }
);

server.registerTool(
  'update_vpn_nodes',
  { title: '更新订阅并重载节点', description: '从订阅源拉取最新节点列表与余额并热重载 Mihomo 内核' },
  async () => ({ content: [{ type: 'text', text: summarize(await updateNodesSnap()) }] })
);

server.registerTool('app_poll_snapshot', { _meta: APP_ONLY }, async () => {
  const snap = await getSnap();
  return { content: [{ type: 'text', text: 'ok' }], structuredContent: snap as any };
});

server.registerTool('app_sync_official', { _meta: APP_ONLY }, async () => {
  const snap = await syncSnap();
  return { content: [{ type: 'text', text: 'synced' }], structuredContent: snap as any };
});

server.registerTool(
  'app_update_config',
  { inputSchema: { patch: z.record(z.any()) }, _meta: APP_ONLY },
  async ({ patch }) => {
    const snap = await updateCfg(patch as Partial<MonitorConfig>);
    return { content: [{ type: 'text', text: 'updated' }], structuredContent: snap as any };
  }
);

server.registerTool(
  'app_select_node',
  { inputSchema: { node: z.string() }, _meta: APP_ONLY },
  async ({ node }) => ({ content: [{ type: 'text', text: 'switched' }], structuredContent: (await selectNodeSnap(node)) as any })
);

server.registerTool(
  'app_toggle_proxy',
  { inputSchema: { enabled: z.boolean().optional() }, _meta: APP_ONLY },
  async ({ enabled }) => ({ content: [{ type: 'text', text: 'toggled' }], structuredContent: (await toggleProxySnap(enabled)) as any })
);

server.registerTool(
  'app_set_mode',
  { inputSchema: { mode: z.enum(['rule', 'global', 'direct']) }, _meta: APP_ONLY },
  async ({ mode }) => ({ content: [{ type: 'text', text: 'mode' }], structuredContent: (await setModeSnap(mode)) as any })
);

server.registerTool('app_test_delays', { _meta: APP_ONLY }, async () => ({
  content: [{ type: 'text', text: 'tested' }], structuredContent: (await testDelaysSnap()) as any
}));
server.registerTool('app_ping_current', { _meta: APP_ONLY }, async () => ({
  content: [{ type: 'text', text: 'pinged' }], structuredContent: (await pingCurrentSnap()) as any
}));

server.registerTool('app_update_nodes', { _meta: APP_ONLY }, async () => ({
  content: [{ type: 'text', text: 'updated' }], structuredContent: (await updateNodesSnap()) as any
}));

server.registerTool(
  'app_get_history',
  { inputSchema: { days: z.number().optional() }, _meta: APP_ONLY },
  async ({ days }) => ({ content: [{ type: 'text', text: 'ok' }], structuredContent: { rows: await getHistoryRows(days || 90) } })
);

server.registerTool(
  'app_day_detail',
  { inputSchema: { date: z.string() }, _meta: APP_ONLY },
  async ({ date }) => ({ content: [{ type: 'text', text: 'ok' }], structuredContent: await getDayDetailObj(date) })
);

server.registerTool('app_connections', { _meta: APP_ONLY }, async () => ({
  content: [{ type: 'text', text: 'ok' }],
  structuredContent: { items: (await callDaemonJson<any[]>('/api/connections')) ?? (await ensureLocalEngine()).getConnectionsList() }
}));

server.registerTool(
  'app_close_conn',
  { inputSchema: { id: z.string().optional(), all: z.boolean().optional() }, _meta: APP_ONLY },
  async ({ id, all }) => {
    const ok = await callDaemonJson('/api/close-conn', 'POST', { id, all });
    if (!ok) {
      const e = await ensureLocalEngine();
      if (all) await e.closeAllConnections(); else if (id) await e.closeConnection(id);
    }
    return { content: [{ type: 'text', text: 'ok' }], structuredContent: { ok: true } };
  }
);

server.registerTool('app_rules', { _meta: APP_ONLY }, async () => ({
  content: [{ type: 'text', text: 'ok' }],
  structuredContent: { items: (await callDaemonJson<any[]>('/api/rules')) ?? (await (await ensureLocalEngine()).getRulesList()) }
}));

server.registerTool(
  'app_core_action',
  { inputSchema: { action: z.string(), payload: z.record(z.any()).optional() }, _meta: APP_ONLY },
  async ({ action, payload }) => {
    const p = payload || {};
    let snap: any = null;
    if (action === 'core_option') snap = (await callDaemon('/api/core-option', 'POST', p)) ?? (await (await ensureLocalEngine()).setCoreOption(p));
    else if (action === 'flush_dns') { await callDaemonJson('/api/flush-dns', 'POST') || await (await ensureLocalEngine()).flushDnsCache(); snap = await getSnap(); }
    else if (action === 'restart_core') snap = (await callDaemon('/api/restart-core', 'POST')) ?? (await (await ensureLocalEngine()).restartCore());
    else if (action === 'switch_profile') snap = (await callDaemon('/api/switch-profile', 'POST', p)) ?? (await (await ensureLocalEngine()).switchProfile(String(p.uid || '')));
    else if (action === 'import_profile') snap = (await callDaemon('/api/import-profile', 'POST', p)) ?? (await (await ensureLocalEngine()).importProfile(String(p.name || ''), String(p.url || '')));
    else if (action === 'smart_select') snap = (await callDaemon('/api/smart-select', 'POST', p)) ?? (await (await ensureLocalEngine()).smartSelectNode({ retest: p.retest !== false }));
    else if (action === 'probe_purity') snap = (await callDaemon('/api/probe-purity', 'POST', p)) ?? (await (await ensureLocalEngine()).probeRegionPurity(p.force !== false));
    return { content: [{ type: 'text', text: 'ok' }], structuredContent: snap };
  }
);

server.registerTool(
  'app_quota_action',
  { inputSchema: { action: z.string(), payload: z.record(z.any()).optional() }, _meta: APP_ONLY },
  async ({ action, payload }) => {
    const p = payload || {};
    let snap: MonitorSnapshot | null = null;
    if (action === 'refresh') snap = (await callDaemon('/api/quota/refresh', 'POST')) ?? await (await ensureLocalEngine()).refreshAiQuota(true);
    else if (action === 'account_meta') snap = (await callDaemon('/api/quota/account-meta', 'POST', p)) ?? (await ensureLocalEngine()).updateQuotaAccountMeta(String(p.email || ''), p.patch || {});
    else if (action === 'remove') snap = (await callDaemon('/api/quota/remove', 'POST', p)) ?? (await ensureLocalEngine()).removeQuotaAccount(String(p.email || ''));
    else if (action === 'bind_manual') snap = (await callDaemon('/api/quota/bind-manual', 'POST', p)) ?? (await ensureLocalEngine()).bindManualQuotaCred(String(p.email || ''), String(p.rawJson || ''));
    else if (action === 'unbind_manual') snap = (await callDaemon('/api/quota/unbind-manual', 'POST', p)) ?? (await ensureLocalEngine()).unbindManualQuotaCred(String(p.email || ''));
    else if (action === 'manual_refresh') snap = (await callDaemon('/api/quota/manual-refresh', 'POST', p)) ?? await (await ensureLocalEngine()).manualRefreshQuotaAccount(String(p.email || ''));
    else if (action === 'bind_codex_api') snap = (await callDaemon('/api/quota/codex-api-key', 'POST', p)) ?? await (await ensureLocalEngine()).bindCodexApiKey(String(p.apiKey || ''), p.providerKey ? String(p.providerKey) : undefined);
    else if (action === 'unbind_codex_api') snap = (await callDaemon('/api/quota/codex-api-key', 'POST', { clear: true, providerKey: p.providerKey })) ?? (await ensureLocalEngine()).unbindCodexApiKey(p.providerKey ? String(p.providerKey) : undefined);
    return { content: [{ type: 'text', text: 'ok' }], structuredContent: (snap ?? await getSnap()) as any };
  }
);

server.registerTool(
  'app_probe_api_fingerprint',
  { inputSchema: { providerKey: z.string().optional(), model: z.string(), mode: z.enum(['quick', 'deep']).optional(), tempApiKey: z.string().optional() }, _meta: APP_ONLY },
  async ({ providerKey, model, mode, tempApiKey }) => {
    const req = { providerKey, model, mode: (mode === 'deep' ? 'deep' : 'quick') as 'quick' | 'deep', tempApiKey };
    const res: any = (await callDaemon('/api/quota/codex-api-fingerprint', 'POST', req)) ?? await (await ensureLocalEngine()).probeCodexApiFingerprint(req);
    return { content: [{ type: 'text', text: res?.headline || 'done' }], structuredContent: res };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
void main();
