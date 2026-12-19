import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { Database } from 'sql.js';
import { DEFAULT_CONFIG } from '../shared/defaults';
import type { AiAccountQuota, AiProvider, AiQuotaPool, DailyLedgerRow, MonitorConfig, NodeUsageStat } from '../shared/types';

export interface StoredQuotaAccount {
  accountKey: string;
  provider: AiProvider;
  email: string;
  alias: string;
  pinned: boolean;
  sortOrder: number;
  tier: AiAccountQuota['tier'];
  tierLabel: string;
  workspaceName?: string | null;
  credits?: { hasCredits: boolean; unlimited: boolean; balance: string | null } | null;
  pools: AiQuotaPool[];
  source: 'local' | 'snapshot' | 'manual';
  lastSyncedAt: number;
}

export function getDataDir(): string {
  const base = process.env.VPN_MONITOR_DATA_DIR
    || path.join(process.env.APPDATA || process.cwd(), 'vpn-billing-monitor');
  fs.mkdirSync(base, { recursive: true });
  return base;
}

function locateWasm(): string | undefined {
  const candidates = [
    path.resolve((process as any).resourcesPath || '', 'sql-wasm.wasm'),
    path.resolve((process as any).resourcesPath || '', 'app.asar.unpacked/node_modules/sql.js/dist/sql-wasm.wasm'),
    path.resolve(__dirname, '../sql-wasm.wasm'),
    path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
    path.resolve(__dirname, '../../node_modules/sql.js/dist/sql-wasm.wasm')
  ];
  return candidates.find(p => p && fs.existsSync(p));
}

export function todayKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export class LedgerStore {
  private db!: Database;
  private readonly dir: string;
  private readonly dbPath: string;
  private readonly cfgPath: string;
  private dirty = false;
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(dir = getDataDir()) {
    this.dir = dir;
    this.dbPath = path.join(dir, 'ledger.db');
    this.cfgPath = path.join(dir, 'config.json');
  }

  async init(): Promise<void> {
    const wasmPath = locateWasm();
    const SQL = await initSqlJs(wasmPath ? { locateFile: () => wasmPath } : undefined);
    this.db = fs.existsSync(this.dbPath)
      ? new SQL.Database(fs.readFileSync(this.dbPath))
      : new SQL.Database();
    this.db.run(`
      CREATE TABLE IF NOT EXISTS daily_usage (
        date TEXT PRIMARY KEY,
        upload_bytes INTEGER NOT NULL DEFAULT 0,
        download_bytes INTEGER NOT NULL DEFAULT 0,
        cost_cny REAL NOT NULL DEFAULT 0,
        end_balance_cny REAL
      );
      CREATE TABLE IF NOT EXISTS node_daily_usage (
        date TEXT NOT NULL,
        node TEXT NOT NULL,
        price_per_gb REAL NOT NULL DEFAULT 0,
        upload_bytes INTEGER NOT NULL DEFAULT 0,
        download_bytes INTEGER NOT NULL DEFAULT 0,
        cost_cny REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (date, node)
      );
      CREATE TABLE IF NOT EXISTS kv_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    this.flushTimer = setInterval(() => this.flush(), 5000);
  }

  loadConfig(): MonitorConfig {
    try {
      if (fs.existsSync(this.cfgPath)) {
        return { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(this.cfgPath, 'utf8')) };
      }
    } catch { /* fallback */ }
    return { ...DEFAULT_CONFIG };
  }

  saveConfig(cfg: MonitorConfig): void {
    const data = JSON.stringify(cfg, null, 2);
    const tmp = `${this.cfgPath}.tmp`;
    try {
      fs.writeFileSync(tmp, data, 'utf8');
      fs.renameSync(tmp, this.cfgPath);
    } catch {
      try { fs.writeFileSync(this.cfgPath, data, 'utf8'); } catch { /* ignore */ }
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  }

  getKv<T>(key: string, fallback: T): T {
    const stmt = this.db.prepare('SELECT value FROM kv_state WHERE key = ?');
    stmt.bind([key]);
    const val = stmt.step() ? (stmt.get()[0] as string) : null;
    stmt.free();
    if (val === null) return fallback;
    try { return JSON.parse(val) as T; } catch { return fallback; }
  }

  setKv(key: string, value: unknown): void {
    this.db.run(
      'INSERT INTO kv_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, JSON.stringify(value)]
    );
    this.dirty = true;
  }

  recordDelta(node: string, pricePerGb: number, up: number, down: number, costCny: number, estBal: number | null): void {
    if (up <= 0 && down <= 0) return;
    const d = todayKey();
    this.db.run(
      `INSERT INTO daily_usage(date, upload_bytes, download_bytes, cost_cny, end_balance_cny)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(date) DO UPDATE SET
         upload_bytes = upload_bytes + excluded.upload_bytes,
         download_bytes = download_bytes + excluded.download_bytes,
         cost_cny = cost_cny + excluded.cost_cny,
         end_balance_cny = COALESCE(excluded.end_balance_cny, end_balance_cny)`,
      [d, up, down, costCny, estBal]
    );
    this.db.run(
      `INSERT INTO node_daily_usage(date, node, price_per_gb, upload_bytes, download_bytes, cost_cny)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(date, node) DO UPDATE SET
         price_per_gb = excluded.price_per_gb,
         upload_bytes = upload_bytes + excluded.upload_bytes,
         download_bytes = download_bytes + excluded.download_bytes,
         cost_cny = cost_cny + excluded.cost_cny`,
      [d, node, pricePerGb, up, down, costCny]
    );
    this.dirty = true;
  }

  getDailyHistory(days = 30): DailyLedgerRow[] {
    const res = this.db.exec(
      `SELECT date, upload_bytes, download_bytes, cost_cny, end_balance_cny
       FROM daily_usage ORDER BY date DESC LIMIT ${Math.max(1, Math.min(365, days))}`
    );
    if (!res.length) return [];
    return res[0].values.map(r => ({
      date: String(r[0]),
      uploadBytes: Number(r[1]),
      downloadBytes: Number(r[2]),
      totalBytes: Number(r[1]) + Number(r[2]),
      costCny: Number(r[3]),
      endBalanceCny: r[4] === null ? null : Number(r[4])
    })).reverse();
  }

  getDayRow(date: string): DailyLedgerRow | null {
    const stmt = this.db.prepare(
      'SELECT date, upload_bytes, download_bytes, cost_cny, end_balance_cny FROM daily_usage WHERE date = ?'
    );
    stmt.bind([date]);
    if (!stmt.step()) { stmt.free(); return null; }
    const r = stmt.get();
    stmt.free();
    return {
      date: String(r[0]),
      uploadBytes: Number(r[1]),
      downloadBytes: Number(r[2]),
      totalBytes: Number(r[1]) + Number(r[2]),
      costCny: Number(r[3]),
      endBalanceCny: r[4] === null ? null : Number(r[4])
    };
  }

  getNodeBreakdown(date = todayKey()): NodeUsageStat[] {
    const stmt = this.db.prepare(
      `SELECT node, price_per_gb, upload_bytes, download_bytes, cost_cny
       FROM node_daily_usage WHERE date = ? ORDER BY cost_cny DESC, (upload_bytes + download_bytes) DESC`
    );
    stmt.bind([date]);
    const rows: NodeUsageStat[] = [];
    while (stmt.step()) {
      const r = stmt.get();
      rows.push({
        node: String(r[0]),
        pricePerGb: Number(r[1]),
        uploadBytes: Number(r[2]),
        downloadBytes: Number(r[3]),
        totalBytes: Number(r[2]) + Number(r[3]),
        costCny: Number(r[4])
      });
    }
    stmt.free();
    return rows;
  }

  getDataDirPath(): string { return this.dir; }

  flush(): void {
    if (!this.dirty || !this.db) return;
    const tmp = `${this.dbPath}.tmp`;
    try {
      fs.writeFileSync(tmp, Buffer.from(this.db.export()));
      fs.renameSync(tmp, this.dbPath);
      this.dirty = false;
    } catch {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  }

  close(): void {
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flush();
    this.db?.close();
  }
}
