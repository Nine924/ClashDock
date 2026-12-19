import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface AccountTelemetryStats {
  totalEqM: number;
  recentRawM: number;
  recentEqM: number;
  recentHitRate: number;
  recentOutputRatio: number;
  recentThinkingShare: number;
  sessionCount: number;
  updatedAt: number;
}

const DEFAULT_STATS: AccountTelemetryStats = {
  totalEqM: 0,
  recentRawM: 0,
  recentEqM: 0,
  recentHitRate: 0.935,
  recentOutputRatio: 0.0081,
  recentThinkingShare: 0.426,
  sessionCount: 0,
  updatedAt: 0
};

const cache = new Map<string, { at: number; stats: AccountTelemetryStats }>();

function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function calcEqTokens(cacheRead: number, uncachedIn: number, cacheWrite: number, output: number): number {
  return cacheRead * 0.05 + uncachedIn * 1.0 + cacheWrite * 1.25 + output * 5.0;
}

function resolveAccountDir(baseDir: string, email: string, allowNewestFallback: boolean): string | null {
  if (!fs.existsSync(baseDir)) return null;
  const clean = email.trim();
  const candidates = [sha256(clean.toLowerCase()), sha256(clean)];
  for (const h of candidates) {
    const p = path.join(baseDir, h);
    if (fs.existsSync(p)) return p;
  }
  if (!allowNewestFallback) return null;
  try {
    const dirs = fs.readdirSync(baseDir)
      .map(name => ({ p: path.join(baseDir, name), st: fs.statSync(path.join(baseDir, name)) }))
      .filter(x => x.st.isDirectory())
      .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
    return dirs[0]?.p || null;
  } catch { return null; }
}

export function readAccountTelemetry(email: string, allowNewestFallback = false): AccountTelemetryStats {
  const key = `${email.toLowerCase()}:${allowNewestFallback ? 1 : 0}`;
  const hit = cache.get(key);
  const now = Date.now();
  if (hit && now - hit.at < 12_000) return hit.stats;

  const baseDir = path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'obsidian-prism', 'telemetry', 'history-v1');
  const dir = resolveAccountDir(baseDir, email, allowNewestFallback);
  if (!dir) return DEFAULT_STATS;

  try {
    const files = fs.readdirSync(dir)
      .filter(n => n.endsWith('.json'))
      .map(n => { const fp = path.join(dir, n); return { fp, mt: fs.statSync(fp).mtimeMs }; })
      .sort((a, b) => b.mt - a.mt);

    let totalEq = 0;
    let recIn = 0, recCr = 0, recCw = 0, recOut = 0, recThink = 0;
    const cutoff = now - 7 * 86_400_000;
    let sessions = 0;

    for (let i = 0; i < files.length; i++) {
      try {
        const j = JSON.parse(fs.readFileSync(files[i].fp, 'utf8'));
        const c = j?.metrics?.counts;
        if (!c) continue;
        const inT = Number(c.input) || 0;
        const crT = Number(c.cacheRead) || 0;
        const cwT = Number(c.cacheWrite) || 0;
        const outT = Number(c.output) || 0;
        const thT = Number(c.thinkingOutput) || 0;
        totalEq += calcEqTokens(crT, inT, cwT, outT);
        sessions++;
        if (files[i].mt >= cutoff || i < 10) {
          recIn += inT; recCr += crT; recCw += cwT; recOut += outT; recThink += thT;
        }
      } catch { /* skip corrupt telemetry file */ }
    }

    const recRawIn = recIn + recCr + recCw;
    const recEq = calcEqTokens(recCr, recIn, recCw, recOut);
    const stats: AccountTelemetryStats = {
      totalEqM: Number((totalEq / 1e6).toFixed(3)),
      recentRawM: Number(((recRawIn + recOut) / 1e6).toFixed(2)),
      recentEqM: Number((recEq / 1e6).toFixed(2)),
      recentHitRate: recRawIn > 0 ? Number((recCr / recRawIn).toFixed(4)) : DEFAULT_STATS.recentHitRate,
      recentOutputRatio: recRawIn > 0 ? Number((recOut / recRawIn).toFixed(5)) : DEFAULT_STATS.recentOutputRatio,
      recentThinkingShare: recOut > 0 ? Number((recThink / recOut).toFixed(4)) : DEFAULT_STATS.recentThinkingShare,
      sessionCount: sessions,
      updatedAt: now
    };
    cache.set(key, { at: now, stats });
    return stats;
  } catch {
    return DEFAULT_STATS;
  }
}
