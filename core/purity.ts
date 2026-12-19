import net from 'node:net';
import tls from 'node:tls';

export interface IpPurityRecord {
  ip: string;
  trustScore: number;
  countryCode: string;
  country: string;
  isResidential: boolean;
  isDatacenter: boolean;
  isVpn: boolean;
  isProxy: boolean;
  isAbuser: boolean;
  abuserScore: string;
  asn: number | null;
  org: string;
  checkedAt: number;
}

export interface UsedIpEntry {
  ip: string;
  trustScore: number;
  firstUsedAt: number;
  lastUsedAt: number;
  useCount: number;
  lastNode: string;
}

function httpsGetViaHttpProxy(proxyPort: number, host: string, reqPath: string, timeoutMs = 5000): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err: Error | null, val = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch { /* ignore */ }
      if (err) reject(err); else resolve(val);
    };
    const sock = net.connect(proxyPort, '127.0.0.1');
    const timer = setTimeout(() => done(new Error('proxy probe timeout')), timeoutMs);
    sock.on('error', e => done(e));
    sock.once('connect', () => {
      sock.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\nConnection: close\r\n\r\n`);
    });
    let head = '';
    const onConnectData = (chunk: Buffer) => {
      head += chunk.toString('latin1');
      const idx = head.indexOf('\r\n\r\n');
      if (idx === -1) return;
      sock.off('data', onConnectData);
      if (!/^HTTP\/1\.[01]\s+200/i.test(head.slice(0, idx))) return done(new Error('proxy CONNECT rejected'));
      const tlsSock = tls.connect({ socket: sock, servername: host });
      tlsSock.on('error', e => done(e));
      tlsSock.once('secureConnect', () => {
        tlsSock.write(`GET ${reqPath} HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: ClashPersonal/1.0\r\nAccept: */*\r\nConnection: close\r\n\r\n`);
      });
      const chunks: Buffer[] = [];
      tlsSock.on('data', d => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
      tlsSock.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const sep = raw.indexOf('\r\n\r\n');
        done(null, sep >= 0 ? raw.slice(sep + 4) : raw);
      });
    };
    sock.on('data', onConnectData);
  });
}

export async function probeExitIpViaProxy(proxyPort: number, timeoutMs = 5000): Promise<string | null> {
  try {
    const body = await httpsGetViaHttpProxy(proxyPort, 'ip.net.coffee', '/cdn-cgi/trace', timeoutMs);
    const m = body.match(/^ip=([0-9a-fA-F.:]+)\s*$/m);
    if (m?.[1]) return m[1].trim();
  } catch { /* fallback below */ }
  try {
    const body = await httpsGetViaHttpProxy(proxyPort, 'api.ipify.org', '/?format=json', timeoutMs);
    const m = body.match(/"ip"\s*:\s*"([0-9a-fA-F.:]+)"/);
    if (m?.[1]) return m[1].trim();
  } catch { /* ignore */ }
  return null;
}

export async function fetchIpNetCoffeePurity(ip: string, timeoutMs = 7000): Promise<IpPurityRecord | null> {
  if (!ip) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`https://ip.net.coffee/api/iprisk/${encodeURIComponent(ip)}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'ClashPersonal/1.0' },
      signal: ctrl.signal
    });
    if (!res.ok) return null;
    const d: any = await res.json();
    if (typeof d?.trust_score !== 'number') return null;
    return {
      ip,
      trustScore: Math.round(d.trust_score),
      countryCode: String(d.countryCode || '').toUpperCase(),
      country: String(d.country || ''),
      isResidential: Boolean(d.isResidential),
      isDatacenter: Boolean(d.is_datacenter),
      isVpn: Boolean(d.is_vpn),
      isProxy: Boolean(d.is_proxy),
      isAbuser: Boolean(d.is_abuser),
      abuserScore: String(d.abuser_score || ''),
      asn: typeof d.asn === 'number' ? d.asn : null,
      org: String(d.asOrganization || d.company_name || ''),
      checkedAt: Date.now()
    };
  } catch { return null; }
  finally { clearTimeout(timer); }
}
