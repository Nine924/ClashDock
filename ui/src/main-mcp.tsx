import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import type { MonitorConfig, MonitorSnapshot } from '@shared/types';
import { Dashboard } from './components/Dashboard';
import './styles.css';

function McpMonitorApp() {
  const [snap, setSnap] = useState<MonitorSnapshot | null>(null);
  const [initialView, setInitialView] = useState<'vpn' | 'quota' | undefined>(undefined);
  const [hostTheme, setHostTheme] = useState<'dark' | 'light'>('dark');
  const appRef = useRef<App | null>(null);
  const pollingRef = useRef(false);

  useEffect(() => {
    const app = new App({ name: 'vpn-billing-monitor', version: '2.0.0' }, {});
    appRef.current = app;

    const applyCtx = (ctx: any) => {
      if (ctx?.theme) {
        applyDocumentTheme(ctx.theme);
        setHostTheme(ctx.theme === 'light' ? 'light' : 'dark');
      }
      if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    app.ontoolresult = (res: any) => {
      if (res?.structuredContent?.timestamp) {
        if (res.structuredContent.initialView === 'quota') setInitialView('quota');
        setSnap(res.structuredContent as MonitorSnapshot);
      }
    };
    app.onhostcontextchanged = applyCtx;

    let timer: ReturnType<typeof setInterval> | null = null;
    void app.connect().then(async () => {
      applyCtx(app.getHostContext());
      const poll = async () => {
        if (pollingRef.current) return;
        pollingRef.current = true;
        try {
          const r: any = await app.callServerTool({ name: 'app_poll_snapshot', arguments: {} });
          if (r?.structuredContent?.timestamp) setSnap(r.structuredContent as MonitorSnapshot);
        } catch { /* ignore */ }
        finally { pollingRef.current = false; }
      };
      await poll();
      timer = setInterval(() => void poll(), 1500);
    });

    return () => { if (timer) clearInterval(timer); };
  }, []);

  const mcpMode = snap?.config.mcpThemeMode || 'smart_yield';
  const yielding = mcpMode === 'host_only' || (mcpMode === 'smart_yield' && Boolean(snap?.detectedHostThemePlugin));
  const theme: 'dark' | 'light' | 'asuka' = yielding
    ? hostTheme
    : snap?.config.theme === 'asuka'
      ? 'asuka'
      : snap?.config.theme === 'light'
        ? 'light'
        : snap?.config.theme === 'dark'
          ? 'dark'
          : hostTheme;
  const glassStyle = snap?.config.glassStyle === 'frosted' ? 'frosted' : 'liquid';
  const glassOpacity = typeof snap?.config.glassOpacity === 'number' ? snap.config.glassOpacity : 0.74;
  const glintStrength = typeof snap?.config.glintStrength === 'number' ? snap.config.glintStrength : 0.25;

  useEffect(() => {
    const el = document.documentElement;
    el.setAttribute('data-theme', theme);
    el.setAttribute('data-glass', glassStyle);
    el.setAttribute('data-host-yield', yielding ? 'on' : 'off');
    el.style.setProperty('--glass-alpha', String(Math.max(0.32, Math.min(1, glassOpacity))));
    el.style.setProperty('--glint-opacity', String(yielding ? 0 : Math.max(0, Math.min(1, glintStrength))));
  }, [theme, glassStyle, glassOpacity, glintStrength, yielding]);

  const callTool = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await appRef.current?.callServerTool({ name, arguments: args });
    if (r?.structuredContent?.timestamp) setSnap(r.structuredContent as MonitorSnapshot);
  };

  if (!snap) {
    return (
      <div style={{ padding: 24, fontSize: 12.5, color: 'var(--text-2)', textAlign: 'center' }}>
        正在连接 Clash Verge 实时计费引擎…
      </div>
    );
  }

  return (
    <Dashboard
      snap={snap}
      mode="mcp"
      theme={theme}
      onToggleTheme={() => {
        const next = theme === 'dark' ? 'light' : theme === 'light' ? 'asuka' : 'dark';
        void callTool('app_update_config', { patch: { theme: next } });
      }}
      onSync={() => callTool('app_sync_official')}
      onUpdateConfig={(patch: Partial<MonitorConfig>) => callTool('app_update_config', { patch })}
      onSelectNode={(node) => callTool('app_select_node', { node })}
      onToggleProxy={() => callTool('app_toggle_proxy')}
      onSetProxyMode={(mode) => callTool('app_set_mode', { mode })}
      onTestDelays={() => callTool('app_test_delays')}
      onSmartSelect={(retest) => callTool('app_core_action', { action: 'smart_select', payload: { retest } })}
      onProbePurity={(force) => callTool('app_core_action', { action: 'probe_purity', payload: { force } })}
      onPingCurrent={() => callTool('app_ping_current')}
      onUpdateNodes={() => callTool('app_update_nodes')}
      onLoadHistory={async (days) => {
        const r: any = await appRef.current?.callServerTool({ name: 'app_get_history', arguments: { days } });
        return r?.structuredContent?.rows || [];
      }}
      onLoadDayDetail={async (date) => {
        const r: any = await appRef.current?.callServerTool({ name: 'app_day_detail', arguments: { date } });
        return r?.structuredContent || { date, row: null, nodes: [] };
      }}
      onLoadConnections={async () => {
        const r: any = await appRef.current?.callServerTool({ name: 'app_connections', arguments: {} });
        return r?.structuredContent?.items || [];
      }}
      onCloseConn={async (id, all) => { await appRef.current?.callServerTool({ name: 'app_close_conn', arguments: { id, all } }); }}
      onLoadRules={async () => {
        const r: any = await appRef.current?.callServerTool({ name: 'app_rules', arguments: {} });
        return r?.structuredContent?.items || [];
      }}
      onCoreOption={(payload) => callTool('app_core_action', { action: 'core_option', payload })}
      onFlushDns={() => callTool('app_core_action', { action: 'flush_dns' })}
      onRestartCore={() => callTool('app_core_action', { action: 'restart_core' })}
      onSwitchProfile={(uid) => callTool('app_core_action', { action: 'switch_profile', payload: { uid } })}
      onImportProfile={(name, url) => callTool('app_core_action', { action: 'import_profile', payload: { name, url } })}
      initialView={initialView}
      onRefreshQuota={() => callTool('app_quota_action', { action: 'refresh' })}
      onUpdateQuotaAccountMeta={(email, patch) => callTool('app_quota_action', { action: 'account_meta', payload: { email, patch } })}
      onRemoveQuotaAccount={(email) => callTool('app_quota_action', { action: 'remove', payload: { email } })}
      onBindManualQuotaCred={(email, rawJson) => callTool('app_quota_action', { action: 'bind_manual', payload: { email, rawJson } })}
      onUnbindManualQuotaCred={(email) => callTool('app_quota_action', { action: 'unbind_manual', payload: { email } })}
      onManualRefreshQuotaAccount={(email) => callTool('app_quota_action', { action: 'manual_refresh', payload: { email } })}
      onBindCodexApiKey={(apiKey, providerKey) => callTool('app_quota_action', { action: 'bind_codex_api', payload: { apiKey, providerKey } })}
      onUnbindCodexApiKey={(providerKey) => callTool('app_quota_action', { action: 'unbind_codex_api', payload: { providerKey } })}
      onProbeCodexApiFingerprint={async (req) => {
        const r: any = await appRef.current?.callServerTool({ name: 'app_probe_api_fingerprint', arguments: req as any });
        if (!r?.structuredContent) throw new Error(r?.content?.[0]?.text || '指纹探针调用失败');
        return r.structuredContent;
      }}
      onOpenRecharge={() => {
        const raw = (snap.config.rechargeUrl || '').trim();
        if (!raw) return;
        const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        void appRef.current?.openLink({ url });
      }}
      onOpenUrl={(url) => void appRef.current?.openLink({ url })}
    />
  );
}

createRoot(document.getElementById('root')!).render(<McpMonitorApp />);
