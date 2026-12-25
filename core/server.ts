import http from 'node:http';
import { DAEMON_PORT } from '../shared/defaults';
import type { BillingMeterEngine } from './meter';

function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise(resolve => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
    });
  });
}

function sendJson(res: http.ServerResponse, code: number, data: unknown) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

export function startLocalApiServer(engine: BillingMeterEngine, port = DAEMON_PORT): http.Server {
  const sseClients = new Set<http.ServerResponse>();
  const unsub = engine.onSnapshot(snap => {
    if (sseClients.size === 0) return;
    const msg = `data: ${JSON.stringify(snap)}\n\n`;
    for (const res of sseClients) {
      if (res.destroyed || res.writableEnded) { sseClients.delete(res); continue; }
      try { res.write(msg); } catch { sseClients.delete(res); }
    }
  });

  const server = http.createServer(async (req, res) => {
    const url = req.url || '/';
    try {
      if (req.method === 'GET' && url === '/api/health') {
        return sendJson(res, 200, { ok: true, pid: process.pid });
      }
      if (req.method === 'GET' && url === '/api/snapshot') {
        return sendJson(res, 200, engine.getSnapshot(true));
      }
      if (req.method === 'GET' && url === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        });
        res.write(`data: ${JSON.stringify(engine.getSnapshot(true))}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        res.on('error', () => sseClients.delete(res));
        return;
      }
      if (req.method === 'POST' && url === '/api/sync') {
        return sendJson(res, 200, await engine.syncOfficial());
      }
      if (req.method === 'POST' && url === '/api/config') {
        const body = await readBody(req);
        return sendJson(res, 200, engine.updateConfig(body));
      }
      if (req.method === 'POST' && url === '/api/select-node') {
        const body = await readBody(req);
        return sendJson(res, 200, await engine.selectNode(String(body?.node || '')));
      }
      if (req.method === 'POST' && url === '/api/toggle-proxy') {
        const body = await readBody(req);
        return sendJson(res, 200, await engine.toggleSystemProxy(body?.enabled));
      }
      if (req.method === 'POST' && url === '/api/mode') {
        const body = await readBody(req);
        return sendJson(res, 200, await engine.setProxyMode(body?.mode));
      }
      if (req.method === 'POST' && url === '/api/test-delays') {
        return sendJson(res, 200, await engine.testNodeDelays());
      }
      if (req.method === 'POST' && url === '/api/smart-select') {
        const b = await readBody(req);
        return sendJson(res, 200, await engine.smartSelectNode({ retest: b?.retest !== false, forcePurity: Boolean(b?.forcePurity) }));
      }
      if (req.method === 'POST' && url === '/api/probe-purity') {
        const b = await readBody(req);
        return sendJson(res, 200, await engine.probeRegionPurity(b?.force !== false));
      }
      if (req.method === 'POST' && url === '/api/ping-current') {
        return sendJson(res, 200, await engine.pingCurrentNode(true));
      }
      if (req.method === 'POST' && url === '/api/update-nodes') {
        return sendJson(res, 200, await engine.updateNodesFromSubscription());
      }
      if (req.method === 'GET' && url.startsWith('/api/history')) {
        const u = new URL(url, 'http://127.0.0.1');
        return sendJson(res, 200, engine.getHistory(Number(u.searchParams.get('days') || 90)));
      }
      if (req.method === 'GET' && url.startsWith('/api/day')) {
        const u = new URL(url, 'http://127.0.0.1');
        return sendJson(res, 200, engine.getDayDetail(u.searchParams.get('date') || ''));
      }
      if (req.method === 'GET' && url === '/api/connections') {
        return sendJson(res, 200, engine.getConnectionsList());
      }
      if (req.method === 'POST' && url === '/api/close-conn') {
        const b = await readBody(req);
        if (b?.all) await engine.closeAllConnections(); else if (b?.id) await engine.closeConnection(String(b.id));
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'GET' && url === '/api/rules') {
        return sendJson(res, 200, await engine.getRulesList());
      }
      if (req.method === 'POST' && url === '/api/core-option') {
        return sendJson(res, 200, await engine.setCoreOption(await readBody(req)));
      }
      if (req.method === 'POST' && url === '/api/flush-dns') {
        await engine.flushDnsCache();
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'POST' && url === '/api/restart-core') {
        return sendJson(res, 200, await engine.restartCore());
      }
      if (req.method === 'POST' && url === '/api/switch-profile') {
        const b = await readBody(req);
        return sendJson(res, 200, await engine.switchProfile(String(b?.uid || '')));
      }
      if (req.method === 'POST' && url === '/api/import-profile') {
        const b = await readBody(req);
        return sendJson(res, 200, await engine.importProfile(String(b?.name || ''), String(b?.url || '')));
      }
      if (req.method === 'POST' && url === '/api/quota/refresh') {
        return sendJson(res, 200, await engine.refreshAiQuota(true));
      }
      if (req.method === 'POST' && url === '/api/quota/account-meta') {
        const b = await readBody(req);
        return sendJson(res, 200, engine.updateQuotaAccountMeta(String(b?.email || ''), b?.patch || {}));
      }
      if (req.method === 'POST' && url === '/api/quota/remove') {
        const b = await readBody(req);
        return sendJson(res, 200, engine.removeQuotaAccount(String(b?.email || '')));
      }
      if (req.method === 'POST' && url === '/api/quota/bind-manual') {
        const b = await readBody(req);
        return sendJson(res, 200, engine.bindManualQuotaCred(String(b?.email || ''), String(b?.rawJson || '')));
      }
      if (req.method === 'POST' && url === '/api/quota/unbind-manual') {
        const b = await readBody(req);
        return sendJson(res, 200, engine.unbindManualQuotaCred(String(b?.email || '')));
      }
      if (req.method === 'POST' && url === '/api/quota/manual-refresh') {
        const b = await readBody(req);
        return sendJson(res, 200, await engine.manualRefreshQuotaAccount(String(b?.email || '')));
      }
      if (req.method === 'POST' && url === '/api/quota/codex-api-key') {
        const b = await readBody(req);
        if (b?.clear) return sendJson(res, 200, engine.unbindCodexApiKey(b?.providerKey ? String(b.providerKey) : undefined));
        return sendJson(res, 200, await engine.bindCodexApiKey(String(b?.apiKey || ''), b?.providerKey ? String(b.providerKey) : undefined));
      }
      if (req.method === 'POST' && url === '/api/quota/codex-api-fingerprint') {
        const b = await readBody(req);
        return sendJson(res, 200, await engine.probeCodexApiFingerprint({
          providerKey: b?.providerKey ? String(b.providerKey) : undefined,
          model: String(b?.model || ''),
          mode: b?.mode === 'deep' ? 'deep' : 'quick',
          tempApiKey: b?.tempApiKey ? String(b.tempApiKey) : undefined
        }));
      }
      sendJson(res, 404, { error: 'Not found' });
    } catch (e: any) {
      sendJson(res, 500, { error: e?.message || 'Internal error' });
    }
  });

  server.on('close', () => { unsub(); sseClients.clear(); });
  server.on('error', () => { /* port busy: another instance already serves */ });
  server.listen(port, '127.0.0.1');
  return server;
}
