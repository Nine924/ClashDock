import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import type { ProfileSummary } from '../shared/types';
import { findClashVergeDir } from './parser';
import type { OfficialSyncResult } from './sync';

function writeYamlAtomic(filePath: string, doc: unknown): void {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, yaml.dump(doc, { lineWidth: -1 }), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function syncVergeSysProxy(enabled: boolean): void {
  const dir = findClashVergeDir();
  if (!dir) return;
  const p = path.join(dir, 'verge.yaml');
  if (!fs.existsSync(p)) return;
  try {
    const raw = fs.readFileSync(p, 'utf8');
    const updated = /^enable_system_proxy\s*:/m.test(raw)
      ? raw.replace(/^enable_system_proxy\s*:.*$/m, `enable_system_proxy: ${enabled}`)
      : `${raw.trimEnd()}\nenable_system_proxy: ${enabled}\n`;
    const tmp = `${p}.tmp`;
    fs.writeFileSync(tmp, updated, 'utf8');
    fs.renameSync(tmp, p);
  } catch { /* ignore */ }
}

export function syncClashConfigField(patch: Record<string, unknown>): void {
  const dir = findClashVergeDir();
  if (!dir) return;
  const p = path.join(dir, 'clash-verge.yaml');
  if (!fs.existsSync(p)) return;
  try {
    const doc = (yaml.load(fs.readFileSync(p, 'utf8')) as Record<string, any>) || {};
    Object.assign(doc, patch);
    writeYamlAtomic(p, doc);
  } catch { /* ignore */ }
}

export function syncSelectedNodeToProfiles(uid: string, group: string, node: string): void {
  const dir = findClashVergeDir();
  if (!dir || !uid || !group || !node) return;
  const p = path.join(dir, 'profiles.yaml');
  if (!fs.existsSync(p)) return;
  try {
    const doc = (yaml.load(fs.readFileSync(p, 'utf8')) as any) || {};
    const item = (doc.items || []).find((i: any) => i.uid === uid);
    if (!item) return;
    const list = Array.isArray(item.selected) ? item.selected : [];
    const hit = list.find((s: any) => s.name === group);
    if (hit) hit.now = node; else list.unshift({ name: group, now: node });
    item.selected = list;
    writeYamlAtomic(p, doc);
  } catch { /* ignore */ }
}

export function listRemoteProfiles(): { currentUid: string; profiles: ProfileSummary[] } {
  const dir = findClashVergeDir();
  if (!dir) return { currentUid: '', profiles: [] };
  const p = path.join(dir, 'profiles.yaml');
  if (!fs.existsSync(p)) return { currentUid: '', profiles: [] };
  try {
    const doc = (yaml.load(fs.readFileSync(p, 'utf8')) as any) || {};
    const currentUid = String(doc.current || '');
    const profiles: ProfileSummary[] = (doc.items || [])
      .filter((i: any) => i.type === 'remote' && i.uid)
      .map((i: any) => ({
        uid: String(i.uid),
        name: String(i.name || i.uid),
        updatedAt: typeof i.updated === 'number' ? i.updated * 1000 : null,
        isCurrent: String(i.uid) === currentUid
      }));
    return { currentUid, profiles };
  } catch { return { currentUid: '', profiles: [] }; }
}

export function switchOrImportProfile(
  opts: { uid?: string; name?: string; url?: string; syncRes?: OfficialSyncResult }
): { uid: string; clashCfgPath: string } | null {
  const dir = findClashVergeDir();
  if (!dir) return null;
  const pPath = path.join(dir, 'profiles.yaml');
  const cvPath = path.join(dir, 'clash-verge.yaml');
  const pDoc = fs.existsSync(pPath) ? ((yaml.load(fs.readFileSync(pPath, 'utf8')) as any) || {}) : { items: [] };
  if (!Array.isArray(pDoc.items)) pDoc.items = [];

  let item: any = null;
  if (opts.uid) {
    item = pDoc.items.find((i: any) => i.uid === opts.uid);
    if (!item) return null;
  } else if (opts.url && opts.syncRes?.rawYaml) {
    const uid = `R${crypto.randomBytes(5).toString('hex')}`;
    const file = `${uid}.yaml`;
    const profPath = path.join(dir, 'profiles', file);
    fs.mkdirSync(path.dirname(profPath), { recursive: true });
    fs.writeFileSync(profPath, opts.syncRes.rawYaml, 'utf8');
    item = {
      uid, type: 'remote', name: (opts.name || '新订阅').trim(), file, url: opts.url.trim(),
      updated: Math.floor(Date.now() / 1000),
      extra: { upload: opts.syncRes.uploadBytes, download: opts.syncRes.downloadBytes, total: opts.syncRes.totalBytes, expire: opts.syncRes.expireTs || 0 },
      option: { update_interval: 1440, allow_auto_update: true }
    };
    pDoc.items.push(item);
  } else {
    return null;
  }

  const profFile = path.join(dir, 'profiles', String(item.file || ''));
  if (!fs.existsSync(profFile) || !fs.existsSync(cvPath)) return null;
  const subDoc = yaml.load(fs.readFileSync(profFile, 'utf8')) as Record<string, any> | null;
  if (!subDoc || !Array.isArray(subDoc.proxies)) return null;

  pDoc.current = item.uid;
  writeYamlAtomic(pPath, pDoc);
  const cvDoc = (yaml.load(fs.readFileSync(cvPath, 'utf8')) as Record<string, any>) || {};
  cvDoc.proxies = subDoc.proxies;
  if (Array.isArray(subDoc['proxy-groups'])) cvDoc['proxy-groups'] = subDoc['proxy-groups'];
  if (Array.isArray(subDoc.rules)) cvDoc.rules = subDoc.rules;
  writeYamlAtomic(cvPath, cvDoc);
  return { uid: item.uid, clashCfgPath: cvPath };
}
