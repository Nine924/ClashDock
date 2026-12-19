import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AiProvider } from '../../shared/types';

function exists(p: string): boolean {
  try { return Boolean(p && fs.existsSync(p)); } catch { return false; }
}

function hasMatchingDir(parent: string, re: RegExp): boolean {
  try {
    return exists(parent) && fs.readdirSync(parent).some(d => re.test(d));
  } catch { return false; }
}

export function locateCodexBinary(): string | null {
  const home = os.homedir();
  const local = process.env.LOCALAPPDATA || '';
  const appData = process.env.APPDATA || '';

  const direct = [
    path.join(home, '.codex', 'plugins', '.plugin-appserver', 'codex.exe'),
    path.join(local, 'Programs', 'Codex', 'codex.exe'),
    path.join(appData, 'npm', 'codex.cmd'),
    path.join(appData, 'npm', 'codex.exe')
  ];
  for (const p of direct) if (exists(p)) return p;

  const localBinRoot = path.join(local, 'OpenAI', 'Codex', 'bin');
  if (exists(localBinRoot)) {
    try {
      const bins = fs.readdirSync(localBinRoot)
        .map(d => path.join(localBinRoot, d, 'codex.exe'))
        .filter(exists)
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
      if (bins[0]) return bins[0];
    } catch { /* ignore */ }
  }

  try {
    const winApps = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'WindowsApps');
    if (exists(winApps)) {
      const pkgs = fs.readdirSync(winApps).filter(d => /^OpenAI\.Codex_/i.test(d)).sort().reverse();
      for (const d of pkgs) {
        const p = path.join(winApps, d, 'app', 'resources', 'codex.exe');
        if (exists(p)) return p;
      }
    }
  } catch { /* WindowsApps ACL may restrict listing */ }

  const pathDirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const exe of ['codex.exe', 'codex.cmd', 'codex']) {
      const p = path.join(dir, exe);
      if (exists(p)) return p;
    }
  }
  return null;
}

export function detectInstalledAiApps(runtime?: { agyConnected?: boolean; codexConnected?: boolean }): {
  antigravity: boolean;
  codex: boolean;
  detected: AiProvider[];
} {
  const home = os.homedir();
  const local = process.env.LOCALAPPDATA || '';
  const appData = process.env.APPDATA || '';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';

  const antigravity = Boolean(
    runtime?.agyConnected
    || exists(path.join(local, 'Programs', 'antigravity', 'Antigravity.exe'))
    || exists(path.join(pf, 'Antigravity', 'Antigravity.exe'))
    || exists(path.join(home, '.gemini', 'antigravity', 'daemon'))
    || exists(path.join(appData, 'Antigravity', 'Preferences'))
    || exists(path.join(appData, 'Antigravity', 'Local State'))
  );

  const codex = Boolean(
    runtime?.codexConnected
    || locateCodexBinary() !== null
    || exists(path.join(home, '.codex', 'auth.json'))
    || exists(path.join(home, '.codex', 'sessions'))
    || hasMatchingDir(path.join(local, 'Packages'), /^OpenAI\.Codex_/i)
  );

  const detected: AiProvider[] = [];
  if (antigravity) detected.push('antigravity');
  if (codex) detected.push('codex');
  return { antigravity, codex, detected };
}
