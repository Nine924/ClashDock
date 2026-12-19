import type { NodePriceInfo } from './types';

export interface RegionInfo {
  code: string;
  flag: string;
  label: string;
  isEmergency?: boolean;
}

const REGION_RULES: Array<[RegionInfo, RegExp]> = [
  [{ code: 'EMERGENCY', flag: '🔥', label: '应急', isEmergency: true }, /欠费|应急|备用|rescue|emerg/i],
  [{ code: 'HK', flag: '🇭🇰', label: '香港' }, /🇭🇰|香港|\bHK\b|Hong\s?Kong/i],
  [{ code: 'TW', flag: '🇹🇼', label: '台湾' }, /🇹🇼|台湾|台灣|\bTW\b|Taiwan|HiNet/i],
  [{ code: 'JP', flag: '🇯🇵', label: '日本' }, /🇯🇵|日本|\bJP\b|Japan|Tokyo|Osaka|NRT|TYO/i],
  [{ code: 'SG', flag: '🇸🇬', label: '新加坡' }, /🇸🇬|新加坡|狮城|\bSG\b|Singapore/i],
  [{ code: 'US', flag: '🇺🇸', label: '美国' }, /🇺🇸|美国|美國|\bUS\b|USA|United\s?States|Los\s?Angeles|Seattle|San\s?Jose/i],
  [{ code: 'KR', flag: '🇰🇷', label: '韩国' }, /🇰🇷|韩国|韓國|\bKR\b|Korea|Seoul/i],
  [{ code: 'TH', flag: '🇹🇭', label: '泰国' }, /🇹🇭|泰国|泰國|\bTH\b|Thailand|Bangkok/i],
  [{ code: 'DE', flag: '🇩🇪', label: '德国' }, /🇩🇪|德国|德國|\bDE\b|Germany|Frankfurt/i],
  [{ code: 'UK', flag: '🇬🇧', label: '英国' }, /🇬🇧|英国|英國|\bUK\b|\bGB\b|Britain|London/i],
  [{ code: 'MY', flag: '🇲🇾', label: '马来' }, /🇲🇾|马来|馬來|\bMY\b|Malaysia/i],
  [{ code: 'CA', flag: '🇨🇦', label: '加拿大' }, /🇨🇦|加拿大|\bCA\b|Canada/i],
  [{ code: 'FR', flag: '🇫🇷', label: '法国' }, /🇫🇷|法国|法國|\bFR\b|France|Paris/i],
  [{ code: 'NL', flag: '🇳🇱', label: '荷兰' }, /🇳🇱|荷兰|荷蘭|\bNL\b|Netherlands/i],
  [{ code: 'AU', flag: '🇦🇺', label: '澳洲' }, /🇦🇺|澳大|澳洲|\bAU\b|Australia|Sydney/i],
  [{ code: 'IN', flag: '🇮🇳', label: '印度' }, /🇮🇳|印度|\bIN\b|India/i],
  [{ code: 'RU', flag: '🇷🇺', label: '俄国' }, /🇷🇺|俄罗|俄國|\bRU\b|Russia/i]
];
const OTHER_REGION: RegionInfo = { code: 'OTHER', flag: '🌐', label: '其他' };

export function parseNodeRegion(name: string): RegionInfo {
  if (!name) return OTHER_REGION;
  for (const [info, re] of REGION_RULES) {
    if (re.test(name)) return info;
  }
  return OTHER_REGION;
}

export function isNodeDead(delayMs?: number | null): boolean {
  return typeof delayMs === 'number' && (delayMs <= 0 || delayMs >= 4500);
}

/** Price is the primary weight (¥0.01/G = +10 pts); delay is a gentle tie-breaker (100ms = +0.4 pts). */
export function scoreNodePriceFirst(node: NodePriceInfo): number {
  const reg = parseNodeRegion(node.name);
  if (isNodeDead(node.delayMs)) return Number.POSITIVE_INFINITY;
  const priceScore = (Number.isFinite(node.pricePerGb) ? node.pricePerGb : 9.99) * 1000;
  const d = node.delayMs;
  const delayScore = typeof d === 'number' && d > 0
    ? Math.min(d, 2500) * 0.004 + (d > 1200 ? 6 : 0)
    : 2.0;
  return priceScore + delayScore + (reg.isEmergency ? 100000 : 0);
}

export function getAvailableRegions(nodes: NodePriceInfo[], preferredOrder: string[] = []): RegionInfo[] {
  const map = new Map<string, RegionInfo>();
  for (const n of nodes) {
    const r = parseNodeRegion(n.name);
    if (!r.isEmergency && !map.has(r.code)) map.set(r.code, r);
  }
  const ordered: RegionInfo[] = [];
  for (const code of preferredOrder) {
    const r = map.get(code);
    if (r) { ordered.push(r); map.delete(code); }
  }
  for (const r of map.values()) ordered.push(r);
  return ordered;
}

function googlePurityTier(n: NodePriceInfo): number {
  if (typeof n.purityScore !== 'number') return 1; // untested: below verified Google-safe
  if (n.purityScore >= 75) return 0;               // Tier 0: meets Google / Antigravity clean bar (75-100)
  if (n.purityScore >= 60) return 1;               // Tier 1: borderline fallback (60-74)
  return 2;                                        // Tier 2: dirty / high-risk (<60)
}

function effectiveCostWithinTier(n: NodePriceInfo, preferPurity: boolean): number {
  const basePrice = Number.isFinite(n.pricePerGb) ? n.pricePerGb : 9.99;
  const d = n.delayMs;
  const delayCost = typeof d === 'number' && d > 0
    ? Math.min(d, 2500) * 0.000004 + (d > 1200 ? 0.01 : 0)
    : 0.001;
  if (!preferPurity || typeof n.purityScore !== 'number') return basePrice + delayCost;
  const usedCredit = n.usedBefore && n.purityScore >= 75 ? 0.015 : 0;
  const purityCredit = Math.max(0, n.purityScore - 75) * 0.0012;
  const routeCredit = /\b(CN2|GIA|IEPL|IPLC)\b/i.test(n.name) ? 0.035 : 0;
  return basePrice - usedCredit - purityCredit - routeCredit + delayCost;
}

export function compareNodeByPolicy(a: NodePriceInfo, b: NodePriceInfo, preferPurity: boolean): number {
  if (preferPurity) {
    const ta = googlePurityTier(a), tb = googlePurityTier(b);
    if (ta !== tb) return ta - tb;
    if (ta === 2 && (a.purityScore ?? 0) !== (b.purityScore ?? 0)) {
      return (b.purityScore ?? 0) - (a.purityScore ?? 0);
    }
    const diff = effectiveCostWithinTier(a, true) - effectiveCostWithinTier(b, true);
    if (Math.abs(diff) > 1e-6) return diff;
  }
  return scoreNodePriceFirst(a) - scoreNodePriceFirst(b);
}

export function pickBestNodeWithStatus(
  nodes: NodePriceInfo[],
  defaultNode: string,
  regionOrder: string[],
  lockRegion = '',
  preferPurity = true
): { node: NodePriceInfo | null; alive: boolean } {
  if (!nodes.length) return { node: null, alive: false };
  const pool = lockRegion ? nodes.filter(n => parseNodeRegion(n.name).code === lockRegion) : nodes;
  if (!pool.length) return { node: null, alive: false };
  if (defaultNode) {
    const def = pool.find(n => n.name === defaultNode);
    if (def && !isNodeDead(def.delayMs)) return { node: def, alive: true };
  }
  const regions = lockRegion
    ? [{ code: lockRegion, flag: '', label: lockRegion }]
    : getAvailableRegions(pool, regionOrder);
  for (const reg of regions) {
    const live = pool
      .filter(n => parseNodeRegion(n.name).code === reg.code && !isNodeDead(n.delayMs))
      .sort((a, b) => compareNodeByPolicy(a, b, preferPurity));
    if (live.length > 0) return { node: live[0], alive: true };
  }
  const fallback = [...pool].sort((a, b) => a.pricePerGb - b.pricePerGb);
  return { node: fallback[0] || null, alive: false };
}

export function pickBestNodeByPolicy(nodes: NodePriceInfo[], defaultNode: string, regionOrder: string[], lockRegion = '', preferPurity = true): NodePriceInfo | null {
  return pickBestNodeWithStatus(nodes, defaultNode, regionOrder, lockRegion, preferPurity).node;
}

export function sortNodesByRegionPolicy(nodes: NodePriceInfo[], regionOrder: string[], preferPurity = true): NodePriceInfo[] {
  const rankMap = new Map<string, number>();
  getAvailableRegions(nodes, regionOrder).forEach((r, i) => rankMap.set(r.code, i));
  return [...nodes].sort((a, b) => {
    const ra = parseNodeRegion(a.name), rb = parseNodeRegion(b.name);
    const ia = ra.isEmergency ? 999 : (rankMap.get(ra.code) ?? 500);
    const ib = rb.isEmergency ? 999 : (rankMap.get(rb.code) ?? 500);
    if (ia !== ib) return ia - ib;
    const da = isNodeDead(a.delayMs), db = isNodeDead(b.delayMs);
    if (da !== db) return da ? 1 : -1;
    const cmp = compareNodeByPolicy(a, b, preferPurity);
    if (cmp !== 0) return cmp;
    return a.pricePerGb - b.pricePerGb;
  });
}
