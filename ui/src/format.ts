import type { ApiDisplayUnit, CodexApiSnapshot, MonitorConfig } from '@shared/types';

export function resolveApiDisplayUnit(cfg?: Partial<MonitorConfig> | null, api?: Partial<CodexApiSnapshot> | null): ApiDisplayUnit {
  if (api?.displayUnit === 'site' || api?.displayUnit === 'cny') return api.displayUnit;
  if (cfg?.codexApiDisplayUnit === 'site' || cfg?.codexApiDisplayUnit === 'cny') return cfg.codexApiDisplayUnit;
  return cfg?.codexApiCurrency === 'usd' ? 'site' : 'cny';
}

export function fmtApiDisplay(cny: number | null | undefined, site: number | null | undefined, unit: ApiDisplayUnit = 'cny', digits = 2): string {
  const val = unit === 'site' ? site : cny;
  if (val === null || val === undefined || !Number.isFinite(val)) return '--';
  return unit === 'site' ? `$${val.toFixed(digits)}` : `¥${val.toFixed(digits)}`;
}

export function resolveApiCnyRate(cfg?: Partial<MonitorConfig> | null, api?: Partial<CodexApiSnapshot> | null): number {
  const eff = Number(api?.effectiveCnyRate) || 0;
  if (eff > 0) return eff;
  const custom = Number(cfg?.codexApiCnyRate) || 0;
  if (custom > 0) return custom;
  const site = Number(api?.siteCnyRate) || 0;
  if (site > 0) return site;
  return 7.2;
}

export function fmtApiMoney(usd: number | null | undefined, cfg?: Partial<MonitorConfig> | null, api?: Partial<CodexApiSnapshot> | null, digits = 2): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return '--';
  if (resolveApiDisplayUnit(cfg, api) === 'site') return `$${usd.toFixed(digits)}`;
  return `¥${(usd * resolveApiCnyRate(cfg, api)).toFixed(digits)}`;
}

export function fmtBytes(b: number): string {
  if (!Number.isFinite(b) || b <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let v = b;
  while (v >= 1024 && idx < units.length - 1) { v /= 1024; idx += 1; }
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${units[idx]}`;
}

export function fmtSpeed(bps: number): string {
  if (bps < 1024) return `${Math.max(0, Math.round(bps))} B/s`;
  if (bps < 1024 ** 2) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / 1024 ** 2).toFixed(2)} MB/s`;
}

export function fmtCny(v: number | null, digits = 2): string {
  if (v === null || !Number.isFinite(v)) return '--';
  return `¥${v.toFixed(digits)}`;
}

export function fmtRelTime(ts: number | null): string {
  if (!ts) return '未同步';
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 10) return '刚刚校准';
  if (sec < 60) return `${sec}秒前`;
  if (sec < 3600) return `${Math.floor(sec / 60)}分钟前`;
  return `${Math.floor(sec / 3600)}小时前`;
}
