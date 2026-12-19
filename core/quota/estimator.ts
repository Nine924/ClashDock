import type { AiQuotaForecast, AiQuotaPool } from '../../shared/types';
import type { AccountTelemetryStats } from './telemetry';

export interface CalibrationState {
  cap5hEqM: number;
  capWeeklyEqM: number;
  samples: number;
  lastTotalEqM: number | null;
}

export const DEFAULT_CALIBRATION: CalibrationState = {
  cap5hEqM: 9.95,
  capWeeklyEqM: 38.4,
  samples: 0,
  lastTotalEqM: null
};

export function findGeminiPool(pools: AiQuotaPool[]): AiQuotaPool | null {
  return pools.find(p => p.poolKey === 'Gemini')
    || pools.find(p => /gemini/i.test(p.poolKey) && !/claude|gpt/i.test(p.poolKey))
    || null;
}

export function findClaudePool(pools: AiQuotaPool[]): AiQuotaPool | null {
  return pools.find(p => /claude|gpt/i.test(p.poolKey) || /claude|gpt/i.test(p.poolLabel)) || null;
}

export function pickGeminiBottleneck(pools: AiQuotaPool[]): { window: '5h' | 'weekly' | null; pct: number | null } {
  const g = findGeminiPool(pools);
  if (!g) return { window: null, pct: null };
  const f = g.fiveHour ? g.fiveHour.remainingPct : null;
  const w = g.weekly ? g.weekly.remainingPct : null;
  if (f !== null && w !== null) {
    return w < f ? { window: 'weekly', pct: w } : { window: '5h', pct: f };
  }
  if (w !== null) return { window: 'weekly', pct: w };
  if (f !== null) return { window: '5h', pct: f };
  return { window: null, pct: null };
}

export function updateCalibration(
  prev: CalibrationState,
  currentTotalEqM: number,
  prevPools: AiQuotaPool[],
  nextPools: AiQuotaPool[]
): CalibrationState {
  const next: CalibrationState = { ...prev };
  if (currentTotalEqM <= 0) return next;
  if (prev.lastTotalEqM === null || currentTotalEqM < prev.lastTotalEqM) {
    return { ...next, lastTotalEqM: currentTotalEqM };
  }
  const deltaEqM = currentTotalEqM - prev.lastTotalEqM;
  if (deltaEqM < 0.12) return next;

  const pg = findGeminiPool(prevPools);
  const ng = findGeminiPool(nextPools);
  let updated = false;

  if (pg?.fiveHour && ng?.fiveHour) {
    const drop5h = pg.fiveHour.remainingPct - ng.fiveHour.remainingPct;
    if (drop5h >= 0.5 && drop5h <= 95) {
      const obs5h = Math.max(3.5, Math.min(45, deltaEqM / (drop5h / 100)));
      next.cap5hEqM = Number((next.cap5hEqM * 0.72 + obs5h * 0.28).toFixed(2));
      updated = true;
    }
  }
  if (pg?.weekly && ng?.weekly) {
    const dropWk = pg.weekly.remainingPct - ng.weekly.remainingPct;
    if (dropWk >= 0.5 && dropWk <= 95) {
      const obsWk = Math.max(12, Math.min(180, deltaEqM / (dropWk / 100)));
      next.capWeeklyEqM = Number((next.capWeeklyEqM * 0.72 + obsWk * 0.28).toFixed(2));
      updated = true;
    }
  }
  if (updated) {
    next.samples += 1;
    next.lastTotalEqM = currentTotalEqM;
  }
  return next;
}

export function computeQuotaForecast(
  pools: AiQuotaPool[],
  telemetry: AccountTelemetryStats,
  calib: CalibrationState
): AiQuotaForecast {
  const g = findGeminiPool(pools);
  const bn = pickGeminiBottleneck(pools);
  const hit = Math.max(0.5, Math.min(0.999, telemetry.recentHitRate || 0.935));
  const outRatio = Math.max(0.001, Math.min(0.15, telemetry.recentOutputRatio || 0.0081));
  const eqPerRaw = Math.max(0.055, 0.05 * hit + 1.0 * (1 - hit) + 5.0 * outRatio);

  const rem5hEq = g?.fiveHour ? (g.fiveHour.remainingPct / 100) * calib.cap5hEqM : null;
  const remWkEq = g?.weekly ? (g.weekly.remainingPct / 100) * calib.capWeeklyEqM : null;
  const remainingEqM = rem5hEq !== null && remWkEq !== null
    ? Math.min(rem5hEq, remWkEq)
    : (remWkEq ?? rem5hEq);

  return {
    bottleneckWindow: bn.window,
    bottleneckPct: bn.pct,
    cap5hEqM: Number(calib.cap5hEqM.toFixed(1)),
    capWeeklyEqM: Number(calib.capWeeklyEqM.toFixed(1)),
    remainingEqM: remainingEqM !== null ? Number(remainingEqM.toFixed(2)) : null,
    remainingRawM: remainingEqM !== null ? Number((remainingEqM / eqPerRaw).toFixed(1)) : null,
    recentHitRate: telemetry.recentHitRate,
    recentThinkingShare: telemetry.recentThinkingShare,
    recentOutputRatio: telemetry.recentOutputRatio,
    recentRawM: telemetry.recentRawM,
    recentEqM: telemetry.recentEqM,
    calibrationSamples: calib.samples
  };
}
