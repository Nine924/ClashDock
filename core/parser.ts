import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import type { MonitorConfig, NodePriceInfo } from '../shared/types';

export interface ClashProfileMeta {
  clashDir: string;
  uid: string;
  name: string;
  file: string;
  url: string;
  updated: number | null;
  upload: number;
  download: number;
  total: number;
  expire: number | null;
  selectedGroup: string;
  selectedNode: string;
  externalController: string;
  secret: string;
}

export function findClashVergeDir(): string | null {
  const appData = process.env.APPDATA || '';
  const local = process.env.LOCALAPPDATA || '';
  const home = process.env.USERPROFILE || '';
  const candidates = [
    path.join(appData, 'io.github.clash-verge-rev.clash-verge-rev'),
    path.join(appData, 'clash-verge'),
    path.join(local, 'io.github.clash-verge-rev.clash-verge-rev'),
    path.join(home, '.config', 'clash-verge'),
    path.join(home, '.config', 'mihomo')
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'profiles.yaml'))) return dir;
  }
  return null;
}

export function isInfoNode(name: string): boolean {
  return /官网|状态|余额|剩余流量|到期|套餐|通知|重置|订阅|expire|balance/i.test(name);
}

export function parseBalanceFromNames(names: string[]): {
  balanceCny: number | null;
  accountStatus: string;
} {
  for (const name of names) {
    const m = name.match(/(?:余额|balance)\s*[：:=]?\s*[¥￥]?\s*([0-9]+(?:\.[0-9]+)?)\s*(?:元|rmb|cny)?/i);
    if (m) {
      const statusM = name.match(/状态\s*[：:=]?\s*([^\s_|]+)/);
      return {
        balanceCny: parseFloat(m[1]),
        accountStatus: statusM ? statusM[1] : '✅'
      };
    }
  }
  return { balanceCny: null, accountStatus: '' };
}

export function parseSubUserInfoHeader(header: string | null | undefined) {
  if (!header) return null;
  const pick = (k: string) => {
    const m = header.match(new RegExp(`${k}=([0-9]+)`, 'i'));
    return m ? Number(m[1]) : 0;
  };
  const expire = pick('expire');
  return {
    upload: pick('upload'),
    download: pick('download'),
    total: pick('total'),
    expire: expire > 0 ? expire : null
  };
}

export function parseNodePrice(
  name: string,
  cfg: MonitorConfig,
  subTotalBytes = 0
): NodePriceInfo {
  const override = cfg.nodePriceOverrides[name];
  if (typeof override === 'number' && Number.isFinite(override) && override >= 0) {
    return {
      name,
      pricePerGb: override,
      multiplier: 1,
      isOverride: true,
      isHighPrice: override >= cfg.highPriceThresholdCny
    };
  }
  const baseUnit =
    cfg.billingMode === 'package_quota' && cfg.packagePriceCny > 0 && subTotalBytes > 1024 ** 3
      ? cfg.packagePriceCny / (subTotalBytes / 1024 ** 3)
      : cfg.billingMode === 'flat_rate'
        ? cfg.flatPricePerGb
        : cfg.defaultPricePerGb;

  if (cfg.billingMode === 'per_node_cny') {
    const pipeM = name.match(/\|\s*[¥￥]?\s*([0-9]+(?:\.[0-9]+)?)\s*(?:元|\/g|\/gb)?\s*$/i);
    if (pipeM) {
      const p = parseFloat(pipeM[1]);
      return { name, pricePerGb: p, multiplier: 1, isOverride: false, isHighPrice: p >= cfg.highPriceThresholdCny };
    }
    const tailM = name.match(/(?:应急|¥|￥|\s)([0-9]+\.[0-9]+)\s*(?:元|\/g|\/gb)?\s*$/i);
    if (tailM) {
      const p = parseFloat(tailM[1]);
      return { name, pricePerGb: p, multiplier: 1, isOverride: false, isHighPrice: p >= cfg.highPriceThresholdCny };
    }
  }
  const mulM = name.match(/([0-9]+(?:\.[0-9]+)?)\s*(?:[xX×]|倍率|倍)/);
  const multiplier = mulM ? parseFloat(mulM[1]) : 1;
  const pricePerGb = Number((baseUnit * multiplier).toFixed(4));
  return {
    name,
    pricePerGb,
    multiplier,
    isOverride: false,
    isHighPrice: pricePerGb >= cfg.highPriceThresholdCny || multiplier >= 2
  };
}

export function extractProxyNamesFromYaml(yamlText: string): string[] {
  try {
    const doc = yaml.load(yamlText) as { proxies?: Array<{ name?: string }> } | null;
    if (doc && Array.isArray(doc.proxies)) {
      return doc.proxies.map(p => String(p?.name || '').trim()).filter(Boolean);
    }
  } catch { /* fallback to regex */ }
  const out: string[] = [];
  const re = /^\s*-\s*\{?[^\n]*?name:\s*['"]?([^'"\r\n,}]+)['"]?/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(yamlText)) !== null) out.push(m[1].trim());
  return out;
}

export function readClashProfileMeta(): ClashProfileMeta | null {
  const clashDir = findClashVergeDir();
  if (!clashDir) return null;
  const raw = fs.readFileSync(path.join(clashDir, 'profiles.yaml'), 'utf8');
  const data = yaml.load(raw) as any;
  const currentUid = data?.current || '';
  const item = (data?.items || []).find((i: any) => i.uid === currentUid)
    || (data?.items || []).find((i: any) => i.type === 'remote');
  if (!item) return null;

  let externalController = '';
  let secret = '';
  const cvPath = path.join(clashDir, 'clash-verge.yaml');
  if (fs.existsSync(cvPath)) {
    const cv = (yaml.load(fs.readFileSync(cvPath, 'utf8')) as any) || {};
    externalController = String(cv['external-controller'] || '').trim();
    secret = String(cv.secret || '').trim();
  }
  const sel = Array.isArray(item.selected) ? item.selected[0] : null;
  return {
    clashDir,
    uid: String(item.uid || ''),
    name: String(item.name || 'Clash Profile'),
    file: String(item.file || ''),
    url: String(item.url || ''),
    updated: typeof item.updated === 'number' ? item.updated * 1000 : null,
    upload: Number(item.extra?.upload || 0),
    download: Number(item.extra?.download || 0),
    total: Number(item.extra?.total || 0),
    expire: item.extra?.expire ? Number(item.extra.expire) : null,
    selectedGroup: String(sel?.name || item.name || ''),
    selectedNode: String(sel?.now || ''),
    externalController,
    secret
  };
}
