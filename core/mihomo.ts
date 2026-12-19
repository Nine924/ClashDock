import fs from 'node:fs';
import http from 'node:http';

export interface MihomoConnection {
  id: string;
  upload: number;
  download: number;
  chains: string[];
  rule?: string;
  rulePayload?: string;
  start?: string;
  metadata?: {
    host?: string;
    destinationIP?: string;
    destinationPort?: string;
    process?: string;
    network?: string;
  };
}

export interface MihomoConnectionsResp {
  downloadTotal: number;
  uploadTotal: number;
  connections: MihomoConnection[] | null;
}

export interface MihomoProxyEntry {
  name: string;
  type: string;
  now?: string;
  all?: string[];
  history?: Array<{ delay: number }>;
}

export interface MihomoEndpoint {
  kind: 'pipe' | 'http';
  target: string;
  secret?: string;
}

export function discoverMihomoEndpoint(
  customUrl?: string,
  customSecret?: string,
  clashController?: string,
  clashSecret?: string
): MihomoEndpoint | null {
  if (customUrl && customUrl.trim()) {
    return { kind: 'http', target: customUrl.trim(), secret: customSecret || '' };
  }
  try {
    const pipes = fs.readdirSync('\\\\.\\pipe\\')
      .filter(p => /verge-mihomo|mihomo/i.test(p))
      .sort((a, b) => (a.includes('production') ? -1 : b.includes('production') ? 1 : 0));
    if (pipes.length > 0) {
      return { kind: 'pipe', target: `\\\\.\\pipe\\${pipes[0]}` };
    }
  } catch { /* pipe enumeration failed */ }

  if (clashController && clashController.trim()) {
    const base = clashController.startsWith('http')
      ? clashController.trim()
      : `http://${clashController.trim()}`;
    return { kind: 'http', target: base, secret: clashSecret || '' };
  }
  return null;
}

function requestJson<T>(ep: MihomoEndpoint, apiPath: string, method = 'GET', body?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const headers: Record<string, string> = {};
    if (ep.secret) headers.Authorization = `Bearer ${ep.secret}`;
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(Buffer.byteLength(payload));
    }
    const opts: http.RequestOptions = ep.kind === 'pipe'
      ? { socketPath: ep.target, path: apiPath, method, headers }
      : (() => {
          const u = new URL(apiPath, ep.target);
          return { hostname: u.hostname, port: u.port || 80, path: u.pathname + u.search, method, headers };
        })();

    const req = http.request(opts, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        if ((res.statusCode || 500) >= 400) {
          let detail = '';
          try { detail = JSON.parse(data)?.message || ''; } catch { /* ignore */ }
          return reject(new Error(`Mihomo HTTP ${res.statusCode}${detail ? `: ${detail.slice(0, 80)}` : ''}`));
        }
        if (!data.trim()) return resolve({} as T);
        try { resolve(JSON.parse(data) as T); }
        catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.setTimeout(apiPath.includes('/delay') ? 7000 : 2500, () => req.destroy(new Error('Mihomo IPC timeout')));
    if (payload) req.write(payload);
    req.end();
  });
}

export const mihomoApi = {
  getVersion: (ep: MihomoEndpoint) => requestJson<{ version: string; meta?: boolean }>(ep, '/version'),
  getProxies: (ep: MihomoEndpoint) => requestJson<{ proxies: Record<string, MihomoProxyEntry> }>(ep, '/proxies'),
  getConnections: (ep: MihomoEndpoint) => requestJson<MihomoConnectionsResp>(ep, '/connections'),
  selectProxy: (ep: MihomoEndpoint, group: string, name: string) =>
    requestJson<unknown>(ep, `/proxies/${encodeURIComponent(group)}`, 'PUT', { name }),
  getConfigs: (ep: MihomoEndpoint) =>
    requestJson<{ mode?: string; 'mixed-port'?: number; 'allow-lan'?: boolean; ipv6?: boolean }>(ep, '/configs'),
  patchConfigs: (ep: MihomoEndpoint, body: Record<string, unknown>) =>
    requestJson<unknown>(ep, '/configs', 'PATCH', body),
  reloadConfig: (ep: MihomoEndpoint, cfgPath: string) =>
    requestJson<unknown>(ep, '/configs?force=true', 'PUT', {
      path: '',
      payload: fs.readFileSync(cfgPath, 'utf8')
    }),
  closeConnection: (ep: MihomoEndpoint, id: string) =>
    requestJson<unknown>(ep, `/connections/${encodeURIComponent(id)}`, 'DELETE'),
  closeAllConnections: (ep: MihomoEndpoint) =>
    requestJson<unknown>(ep, '/connections', 'DELETE'),
  getRules: (ep: MihomoEndpoint) =>
    requestJson<{ rules?: Array<{ type: string; payload: string; proxy: string }> }>(ep, '/rules'),
  flushFakeIp: (ep: MihomoEndpoint) =>
    requestJson<unknown>(ep, '/cache/fakeip/flush', 'POST'),
  testGroupDelay: (ep: MihomoEndpoint, group: string) =>
    requestJson<Record<string, number>>(
      ep,
      `/group/${encodeURIComponent(group)}/delay?timeout=6000&url=${encodeURIComponent('https://www.gstatic.com/generate_204')}`
    ),
  testProxyDelay: (ep: MihomoEndpoint, name: string) =>
    requestJson<{ delay?: number }>(
      ep,
      `/proxies/${encodeURIComponent(name)}/delay?timeout=5500&url=${encodeURIComponent('https://www.gstatic.com/generate_204')}`
    )
};
