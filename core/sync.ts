import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import yaml from 'js-yaml';
import {
  ClashProfileMeta,
  extractProxyNamesFromYaml,
  isInfoNode,
  parseBalanceFromNames,
  parseSubUserInfoHeader
} from './parser';

export interface SubApplyResult {
  cvPath: string;
  proxiesChanged: boolean;
  changedNodes: string[];
  prevCvRaw?: string;
}

export async function checkDirectInternetOnline(timeoutMs = 2200): Promise<boolean> {
  for (const url of ['https://connect.rom.miui.com/generate_204', 'https://www.baidu.com']) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { method: 'HEAD', signal: ctrl.signal });
      if (r.status > 0 && r.status < 500) return true;
    } catch { /* try next */ }
    finally { clearTimeout(t); }
  }
  return false;
}

function proxyFingerprintMap(proxies: any[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const p of proxies || []) {
    const name = String(p?.name || '');
    if (!name || isInfoNode(name)) continue;
    const { name: _n, ...rest } = p;
    m.set(name, JSON.stringify(rest));
  }
  return m;
}

export interface OfficialSyncResult {
  balanceCny: number | null;
  accountStatus: string;
  proxyNames: string[];
  uploadBytes: number;
  downloadBytes: number;
  totalBytes: number;
  expireTs: number | null;
  syncedAt: number;
  source: 'local_cache' | 'remote_sub';
  rawYaml?: string;
}

export function readLocalProfileCache(meta: ClashProfileMeta): OfficialSyncResult {
  let proxyNames: string[] = [];
  let fileMtime = 0;
  if (meta.file) {
    const p = path.join(meta.clashDir, 'profiles', meta.file);
    if (fs.existsSync(p)) {
      proxyNames = extractProxyNamesFromYaml(fs.readFileSync(p, 'utf8'));
      try { fileMtime = fs.statSync(p).mtimeMs || 0; } catch { /* ignore */ }
    }
  }
  const { balanceCny, accountStatus } = parseBalanceFromNames(proxyNames);
  return {
    balanceCny,
    accountStatus,
    proxyNames,
    uploadBytes: meta.upload,
    downloadBytes: meta.download,
    totalBytes: meta.total,
    expireTs: meta.expire,
    syncedAt: meta.updated || fileMtime || 0,
    source: 'local_cache'
  };
}

function formatSyncError(err: any): string {
  if (typeof err?.status === 'number') return err.message || `订阅拉取失败 (HTTP ${err.status})`;
  const code = String(err?.cause?.code || err?.code || '').toUpperCase();
  if (err?.name === 'AbortError' || code.includes('TIMEOUT') || /timeout/i.test(String(err?.message || ''))) return '订阅同步超时，稍后将自动重试';
  if (['ENETUNREACH', 'EHOSTUNREACH', 'ENOTFOUND', 'EAI_AGAIN'].includes(code)) return '网络尚未就绪，稍后将自动重试';
  if (['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET', 'ECONNREFUSED'].includes(code)) return '订阅连接中断，稍后将自动重试';
  if (code.includes('CERT') || code.includes('TLS')) return `订阅证书校验异常 (${code})`;
  const msg = String(err?.message || '').trim();
  return !msg || /^fetch failed$/i.test(msg) ? '订阅同步暂不可达，稍后将自动重试' : msg;
}

function requestViaHttpProxy(targetUrl: string, proxyPort: number, timeoutMs = 10000, hops = 0): Promise<{ status: number; userInfo: string | null; retryAfter: string | null; text: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const isHttps = u.protocol === 'https:';
    const dstPort = Number(u.port || (isHttps ? 443 : 80));
    const hdrs = { 'User-Agent': 'clash-verge/v2.2.3', Accept: 'text/yaml, text/plain, */*', Connection: 'close' };
    const onRes = (res: http.IncomingMessage, cleanup?: () => void) => {
      const status = res.statusCode || 0;
      const loc = res.headers.location;
      if (loc && [301, 302, 303, 307, 308].includes(status) && hops < 3) {
        res.resume(); cleanup?.();
        return requestViaHttpProxy(new URL(loc, u).toString(), proxyPort, timeoutMs, hops + 1).then(resolve, reject);
      }
      const chunks: Buffer[] = [];
      res.on('data', d => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
      res.on('end', () => {
        cleanup?.();
        const ui = res.headers['subscription-userinfo'], ra = res.headers['retry-after'];
        resolve({ status, userInfo: Array.isArray(ui) ? ui[0] : (ui || null), retryAfter: Array.isArray(ra) ? ra[0] : (ra || null), text: Buffer.concat(chunks).toString('utf8') });
      });
    };
    if (!isHttps) {
      const req = http.request({ host: '127.0.0.1', port: proxyPort, path: targetUrl, method: 'GET', headers: hdrs, timeout: timeoutMs }, r => onRes(r));
      req.on('timeout', () => req.destroy(new Error('proxy timeout'))).on('error', reject).end();
      return;
    }
    let settled = false;
    const fail = (e: Error) => { if (!settled) { settled = true; clearTimeout(timer); reject(e); } };
    const sock = net.connect(proxyPort, '127.0.0.1');
    const timer = setTimeout(() => { sock.destroy(); fail(new Error('proxy timeout')); }, timeoutMs);
    sock.on('error', fail);
    sock.once('connect', () => sock.write(`CONNECT ${u.hostname}:${dstPort} HTTP/1.1\r\nHost: ${u.hostname}:${dstPort}\r\nConnection: close\r\n\r\n`));
    let head = '';
    const onD = (c: Buffer) => {
      head += c.toString('latin1');
      const idx = head.indexOf('\r\n\r\n');
      if (idx === -1) return;
      sock.off('data', onD);
      if (!/^HTTP\/1\.[01]\s+200/i.test(head.slice(0, idx))) { sock.destroy(); return fail(new Error('proxy CONNECT failed')); }
      const tlsSock = tls.connect({ socket: sock, ...(net.isIP(u.hostname) ? {} : { servername: u.hostname }), checkServerIdentity: (_h, cert) => tls.checkServerIdentity(u.hostname, cert) });
      tlsSock.on('error', fail);
      const req = https.request({ hostname: u.hostname, port: dstPort, path: u.pathname + u.search, method: 'GET', headers: { ...hdrs, Host: u.host }, createConnection: () => tlsSock },
        r => onRes(r, () => { settled = true; clearTimeout(timer); tlsSock.destroy(); }));
      req.on('error', e => { tlsSock.destroy(); fail(e); }).end();
    };
    sock.on('data', onD);
  });
}

function buildOfficialResult(status: number, userInfo: string | null, retryAfter: string | null, rawText: string): OfficialSyncResult {
  if (status < 200 || status >= 300) {
    const err: any = new Error(`订阅拉取失败 (HTTP ${status})`);
    err.status = status;
    const ra = Number(retryAfter);
    if (Number.isFinite(ra) && ra > 0) err.retryAfterSec = ra;
    throw err;
  }
  const hdr = parseSubUserInfoHeader(userInfo);
  let text = rawText;
  if (!/proxies\s*:/i.test(text) && /^[A-Za-z0-9+/=\r\n]+$/.test(text.trim())) {
    try { text = Buffer.from(text.trim(), 'base64').toString('utf8'); } catch { /* ignore */ }
  }
  const proxyNames = extractProxyNamesFromYaml(text);
  const { balanceCny, accountStatus } = parseBalanceFromNames(proxyNames);
  return { balanceCny, accountStatus, proxyNames, uploadBytes: hdr?.upload ?? 0, downloadBytes: hdr?.download ?? 0, totalBytes: hdr?.total ?? 0, expireTs: hdr?.expire ?? null, syncedAt: Date.now(), source: 'remote_sub', rawYaml: text };
}

export async function fetchOfficialSubscription(subUrl: string, opts?: { proxyPort?: number }): Promise<OfficialSyncResult> {
  const tryDirect = async (timeoutMs: number) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(subUrl, { headers: { 'User-Agent': 'clash-verge/v2.2.3', Accept: 'text/yaml, text/plain, */*' }, signal: ctrl.signal });
      return buildOfficialResult(res.status, res.headers.get('subscription-userinfo'), res.headers.get('retry-after'), await res.text());
    } finally { clearTimeout(timer); }
  };
  let lastErr: any = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try { return await tryDirect(10000); } catch (e: any) {
      if (typeof e?.status === 'number') throw e;
      lastErr = e;
      if (attempt === 0) await new Promise(r => setTimeout(r, 1500));
    }
  }
  if (opts?.proxyPort && opts.proxyPort > 0) {
    try {
      const r = await requestViaHttpProxy(subUrl, opts.proxyPort, 10000);
      return buildOfficialResult(r.status, r.userInfo, r.retryAfter, r.text);
    } catch (e: any) {
      if (typeof e?.status === 'number') throw e;
      lastErr = e;
    }
  }
  const wrapped: any = new Error(formatSyncError(lastErr));
  wrapped.isNetworkError = true;
  throw wrapped;
}

export function applySubscriptionToClash(meta: ClashProfileMeta, res: OfficialSyncResult, keepMixedPort?: number): SubApplyResult | null {
  if (!res.rawYaml || !meta.file) return null;
  const subDoc = yaml.load(res.rawYaml) as Record<string, any> | null;
  if (!subDoc || !Array.isArray(subDoc.proxies) || subDoc.proxies.length === 0) return null;

  const profilePath = path.join(meta.clashDir, 'profiles', meta.file);
  const pTmp = `${profilePath}.tmp`;
  fs.writeFileSync(pTmp, res.rawYaml, 'utf8');
  fs.renameSync(pTmp, profilePath);

  const pYamlPath = path.join(meta.clashDir, 'profiles.yaml');
  if (fs.existsSync(pYamlPath)) {
    const pDoc = (yaml.load(fs.readFileSync(pYamlPath, 'utf8')) as any) || {};
    const target = (pDoc.items || []).find((i: any) => i.uid === meta.uid);
    if (target) {
      target.updated = Math.floor(res.syncedAt / 1000);
      if (res.totalBytes > 0 || res.uploadBytes > 0 || res.downloadBytes > 0) {
        target.extra = {
          upload: res.uploadBytes,
          download: res.downloadBytes,
          total: res.totalBytes,
          expire: res.expireTs ?? target.extra?.expire ?? 0
        };
      }
      const pyTmp = `${pYamlPath}.tmp`;
      fs.writeFileSync(pyTmp, yaml.dump(pDoc, { lineWidth: -1 }), 'utf8');
      fs.renameSync(pyTmp, pYamlPath);
    }
  }

  const cvPath = path.join(meta.clashDir, 'clash-verge.yaml');
  if (!fs.existsSync(cvPath)) return null;
  const prevCvRaw = fs.readFileSync(cvPath, 'utf8');
  const cvDoc = (yaml.load(prevCvRaw) as any) || {};
  const oldFp = proxyFingerprintMap(Array.isArray(cvDoc.proxies) ? cvDoc.proxies : []);
  const newFp = proxyFingerprintMap(subDoc.proxies);
  const changedNodes: string[] = [];
  for (const [k, v] of newFp.entries()) if (oldFp.get(k) !== v) changedNodes.push(k);
  for (const k of oldFp.keys()) if (!newFp.has(k)) changedNodes.push(k);
  const proxiesChanged = changedNodes.length > 0;

  cvDoc.proxies = subDoc.proxies;
  if (Array.isArray(subDoc['proxy-groups'])) cvDoc['proxy-groups'] = subDoc['proxy-groups'];
  if (Array.isArray(subDoc.rules)) cvDoc.rules = subDoc.rules;
  if (keepMixedPort && keepMixedPort > 0) cvDoc['mixed-port'] = keepMixedPort;
  const cvTmp = `${cvPath}.tmp`;
  fs.writeFileSync(cvTmp, yaml.dump(cvDoc, { lineWidth: -1 }), 'utf8');
  fs.renameSync(cvTmp, cvPath);
  return { cvPath, proxiesChanged, changedNodes, prevCvRaw };
}
