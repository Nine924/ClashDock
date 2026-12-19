import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from './store';

const MAX_LOG_BYTES = 2 * 1024 * 1024;
const KEEP_TAIL_BYTES = 512 * 1024;

function ts(): string {
  const d = new Date();
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

function appendRolling(filename: string, line: string): void {
  try {
    const dir = getDataDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, filename);
    if (fs.existsSync(file)) {
      const sz = fs.statSync(file).size;
      if (sz > MAX_LOG_BYTES) {
        const buf = fs.readFileSync(file);
        fs.writeFileSync(file, buf.subarray(Math.max(0, buf.length - KEEP_TAIL_BYTES)));
      }
    }
    fs.appendFileSync(file, `${line}\n`, 'utf8');
  } catch { /* never crash runtime on log IO */ }
}

export function logDiag(category: string, message: string, detail?: Record<string, unknown>): void {
  const extra = detail ? ` ${JSON.stringify(detail)}` : '';
  appendRolling('diagnostics.log', `[${ts()}] [${category}] ${message}${extra}`);
}

const KERNEL_IMPORTANT_RE = /level=(warning|error|fatal)|\b(eof|reset|refused|timeout|deadline|canceled|broken pipe|forcibly closed|closed|failed|start|listening|dial|proxy)\b/i;

export function logKernelLine(rawLine: string, force = false): void {
  const line = rawLine.trim();
  if (!line) return;
  if (!force && !KERNEL_IMPORTANT_RE.test(line)) return;
  appendRolling('mihomo-kernel.log', `[${ts()}] ${line.slice(0, 600)}`);
}
