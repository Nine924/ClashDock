import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ApiClientSource, CustomApiProviderConfig } from '../../shared/types';
import type { ParsedDshConfig } from './dsh-api-reader';

export interface DiscoveredApiProvider {
  key: string;
  name: string;
  origin: string;
  baseUrl: string;
  activeModel: string;
  clients: ApiClientSource[];
  codexProviderIds: string[];
  dshProviderIds: string[];
  envKeyNames: string[];
  authApiKey: string;
  isPrimary: boolean;
  isManual?: boolean;
}

export interface MultiApiDiscoveryResult {
  providers: DiscoveredApiProvider[];
  hiddenProviders: Array<{ key: string; name: string; origin: string }>;
  primaryKey: string;
  codexActiveProviderId: string;
  codexActiveModel: string;
}

function normOrigin(urlStr: string): string {
  try {
    const u = new URL(urlStr.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin.toLowerCase();
  } catch { return ''; }
}

function isLocalHost(origin: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(origin);
}

export function discoverAllApiProviders(
  dshCfg: ParsedDshConfig,
  opts?: { customProviders?: CustomApiProviderConfig[]; hiddenProviders?: string[] }
): MultiApiDiscoveryResult {
  const byOrigin = new Map<string, DiscoveredApiProvider>();
  const ensure = (baseUrl: string, name: string, client: ApiClientSource): DiscoveredApiProvider | null => {
    const cleanUrl = baseUrl.trim().replace(/\/+$/, '');
    const origin = normOrigin(cleanUrl);
    if (!origin || isLocalHost(origin)) return null;
    let p = byOrigin.get(origin);
    if (!p) {
      let hostName = origin;
      try { hostName = new URL(origin).hostname; } catch { /* ignore */ }
      p = { key: origin, name: name.trim() || hostName, origin, baseUrl: cleanUrl, activeModel: '', clients: [], codexProviderIds: [], dshProviderIds: [], envKeyNames: [], authApiKey: '', isPrimary: false };
      byOrigin.set(origin, p);
    }
    if (!p.clients.includes(client)) p.clients.push(client);
    return p;
  };

  let codexActiveId = '', codexActiveModel = '', primaryKey = '';
  const codexDir = path.join(os.homedir(), '.codex');
  const codexMap: Record<string, Record<string, string>> = {};
  try {
    const txt = fs.readFileSync(path.join(codexDir, 'config.toml'), 'utf8');
    let sec = '';
    for (const raw of txt.split(/\r?\n/)) {
      const line = raw.replace(/#.*$/, '').trim();
      if (!line) continue;
      const sm = line.match(/^\[([^\]]+)\]$/);
      if (sm) { sec = sm[1].trim(); continue; }
      const kv = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
      if (!kv) continue;
      const val = kv[2].trim().replace(/^["']|["']$/g, '');
      if (!sec) {
        if (kv[1] === 'model_provider') codexActiveId = val;
        else if (kv[1] === 'model') codexActiveModel = val;
      } else if (sec.startsWith('model_providers.')) {
        const pid = sec.slice('model_providers.'.length).replace(/^["']|["']$/g, '');
        (codexMap[pid] ||= {})[kv[1]] = val;
      }
    }
  } catch { /* no codex config */ }

  let authKey = '';
  try {
    const aj = JSON.parse(fs.readFileSync(path.join(codexDir, 'auth.json'), 'utf8'));
    if (typeof aj?.OPENAI_API_KEY === 'string') authKey = aj.OPENAI_API_KEY.trim();
  } catch { /* no auth.json */ }

  for (const [pid, cfg] of Object.entries(codexMap)) {
    if (!cfg.base_url) continue;
    const p = ensure(cfg.base_url, cfg.name || pid, 'codex');
    if (!p) continue;
    if (!p.codexProviderIds.includes(pid)) p.codexProviderIds.push(pid);
    if (cfg.env_key && !p.envKeyNames.includes(cfg.env_key)) p.envKeyNames.push(cfg.env_key);
    if (pid === codexActiveId) {
      p.isPrimary = true; primaryKey = p.key;
      if (cfg.name) p.name = cfg.name.trim();
      if (codexActiveModel) p.activeModel = codexActiveModel;
    }
  }
  if (!primaryKey && authKey) {
    const p = ensure('https://api.openai.com/v1', 'OpenAI API', 'codex');
    if (p) { p.codexProviderIds.push('openai'); p.envKeyNames.push('OPENAI_API_KEY'); p.authApiKey = authKey; p.isPrimary = true; primaryKey = p.key; if (codexActiveModel) p.activeModel = codexActiveModel; }
  }

  for (const dp of dshCfg.providers) {
    const p = ensure(dp.baseUrl, dp.displayName || dp.id, 'dsh');
    if (!p) continue;
    if (!p.dshProviderIds.includes(dp.id)) p.dshProviderIds.push(dp.id);
    if (dp.apiKeyEnv && !p.envKeyNames.includes(dp.apiKeyEnv)) p.envKeyNames.push(dp.apiKeyEnv);
    if (!p.activeModel && dp.models[0]) p.activeModel = dp.models[0];
  }

  try {
    const oc = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.config', 'opencode', 'opencode.json'), 'utf8'));
    for (const [pid, raw] of Object.entries<any>(oc?.provider || {})) {
      const bu = raw?.options?.baseURL || raw?.options?.baseUrl || raw?.baseURL;
      if (typeof bu !== 'string') continue;
      const p = ensure(bu, String(raw?.name || pid), 'opencode');
      if (p && !p.activeModel && raw?.models && typeof raw.models === 'object') {
        p.activeModel = Object.keys(raw.models)[0] || '';
      }
    }
  } catch { /* no opencode */ }

  for (const fn of ['settings.json', 'settings.local.json']) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', fn), 'utf8'));
      const bu = j?.env?.ANTHROPIC_BASE_URL;
      if (typeof bu === 'string') {
        const p = ensure(bu, 'Claude API', 'claude');
        if (p && !p.envKeyNames.includes('ANTHROPIC_AUTH_TOKEN')) p.envKeyNames.push('ANTHROPIC_AUTH_TOKEN');
      }
    } catch { /* no claude settings */ }
  }

  const customKeys = new Set<string>();
  for (const cp of Array.isArray(opts?.customProviders) ? opts!.customProviders : []) {
    if (!cp?.baseUrl) continue;
    const cleanUrl = cp.baseUrl.trim().replace(/\/+$/, '');
    const origin = normOrigin(cleanUrl);
    if (!origin) continue;
    customKeys.add(origin);
    let p = byOrigin.get(origin);
    if (!p) {
      let hostName = origin;
      try { hostName = new URL(origin).hostname; } catch { /* ignore */ }
      p = { key: origin, name: (cp.name || '').trim() || hostName, origin, baseUrl: cleanUrl, activeModel: '', clients: [], codexProviderIds: [], dshProviderIds: [], envKeyNames: [], authApiKey: '', isPrimary: false, isManual: true };
      byOrigin.set(origin, p);
    } else if ((cp.name || '').trim()) {
      p.name = cp.name.trim();
    }
    for (const id of Array.isArray(cp.matchIds) ? cp.matchIds : []) {
      const m = String(id || '').trim();
      if (!m) continue;
      if (!p.codexProviderIds.includes(m)) p.codexProviderIds.push(m);
      if (!p.dshProviderIds.includes(m)) p.dshProviderIds.push(m);
    }
  }

  const hiddenSet = new Set((Array.isArray(opts?.hiddenProviders) ? opts!.hiddenProviders : []).map(x => String(x || '').trim().toLowerCase()).filter(Boolean));
  const hiddenProviders: Array<{ key: string; name: string; origin: string }> = [];
  const visible: DiscoveredApiProvider[] = [];
  for (const p of byOrigin.values()) {
    if (hiddenSet.has(p.key.toLowerCase()) && !customKeys.has(p.key)) {
      hiddenProviders.push({ key: p.key, name: p.name, origin: p.origin });
    } else {
      visible.push(p);
    }
  }
  const list = visible.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || b.clients.length - a.clients.length || a.name.localeCompare(b.name));
  if (!list.some(p => p.key === primaryKey)) {
    primaryKey = list[0]?.key || '';
    if (list[0]) list[0].isPrimary = true;
  }
  return { providers: list, hiddenProviders, primaryKey, codexActiveProviderId: codexActiveId, codexActiveModel };
}
