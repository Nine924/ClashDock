import fs from 'node:fs';
import path from 'node:path';
import type { AiQuotaDailyStat } from '../../shared/types';
import { todayKey, type StoredQuotaAccount } from '../store';
import type { CalibrationState } from './estimator';

interface QuotaDiskData {
  accounts: Record<string, StoredQuotaAccount>;
  daily: Record<string, Record<string, { consumedPct: number; samples: number }>>;
  calib: Record<string, CalibrationState>;
}

export class QuotaFileStore {
  private readonly filePath: string;
  private data: QuotaDiskData;

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, 'ai_quota.json');
    this.data = this.load();
  }

  private load(): QuotaDiskData {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        const rawAcc = parsed?.accounts || {};
        const accounts: Record<string, StoredQuotaAccount> = {};
        for (const [k, v] of Object.entries<any>(rawAcc)) {
          if (!v || typeof v !== 'object') continue;
          const provider = v.provider === 'codex' ? 'codex' : 'antigravity';
          const accountKey = String(v.accountKey || k);
          accounts[accountKey] = { ...v, provider, accountKey };
        }
        return { accounts, daily: parsed?.daily || {}, calib: parsed?.calib || {} };
      }
    } catch { /* fallback */ }
    return { accounts: {}, daily: {}, calib: {} };
  }

  private save(): void {
    try {
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch { /* ignore */ }
  }

  listAccounts(): StoredQuotaAccount[] {
    return Object.values(this.data.accounts);
  }

  findAccount(id: string): StoredQuotaAccount | undefined {
    const key = id.trim().toLowerCase();
    return this.data.accounts[key] || Object.values(this.data.accounts).find(a => a.accountKey === key || a.email === key);
  }

  upsertAccount(a: StoredQuotaAccount): void {
    const key = a.accountKey || (a.provider === 'codex' ? `codex:${a.email}` : a.email);
    this.data.accounts[key] = { ...a, accountKey: key };
    this.save();
  }

  deleteAccount(id: string): void {
    const found = this.findAccount(id);
    const key = found ? found.accountKey : id.trim().toLowerCase();
    delete this.data.accounts[key];
    delete this.data.daily[key];
    delete this.data.calib[key];
    this.save();
  }

  recordDelta(accountKey: string, deltaPct: number, date = todayKey()): void {
    const d = Math.max(0, Number(deltaPct.toFixed(2)));
    if (!this.data.daily[accountKey]) this.data.daily[accountKey] = {};
    const cur = this.data.daily[accountKey][date] || { consumedPct: 0, samples: 0 };
    cur.consumedPct = Number((cur.consumedPct + d).toFixed(1));
    cur.samples += 1;
    this.data.daily[accountKey][date] = cur;
    this.save();
  }

  getDaily7d(email: string, days = 7): AiQuotaDailyStat[] {
    const map = this.data.daily[email] || {};
    const out: AiQuotaDailyStat[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const dt = todayKey(new Date(Date.now() - i * 86_400_000));
      const row = map[dt];
      out.push({ date: dt, consumedPct: row ? row.consumedPct : 0, samples: row ? row.samples : 0 });
    }
    return out;
  }

  getCalib(email: string): Partial<CalibrationState> { return this.data.calib[email] || {}; }
  setCalib(email: string, c: CalibrationState): void { this.data.calib[email] = c; this.save(); }
}
