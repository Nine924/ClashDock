import { APP_VERSION, compareVersions, createDefaultUpdateInfo, EMBEDDED_RELEASES, normalizeVersion, RELEASES_API_URL, RELEASES_URL } from '../shared/changelog';
import type { ReleaseChangeItem, ReleaseChangeTag, ReleaseNote, UpdateInfo } from '../shared/types';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

function detectTag(text: string): ReleaseChangeTag {
  if (/修复|解决|避免|fix|bug|🛠|🐛/i.test(text)) return 'fix';
  if (/性能|优化|提速|省流|缩放|轻量|perf|⚡/i.test(text)) return 'perf';
  if (/图标|视觉|外观|主题|玻璃|界面|ui|🎨|🖼/i.test(text)) return 'ui';
  return 'feat';
}

function parseReleaseBody(body: string): ReleaseChangeItem[] {
  const items: ReleaseChangeItem[] = [];
  for (const raw of String(body || '').split(/\r?\n/)) {
    const m = raw.match(/^\s*[-*•]\s+(.+)$/);
    if (!m) continue;
    const clean = m[1].replace(/\*\*|__/g, '').replace(/`([^`]+)`/g, '$1').trim();
    if (!clean || /^sha256|^checksum|ClashDock-(Setup|Portable)/i.test(clean)) continue;
    const tag = detectTag(clean);
    const stripped = clean.replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\s]+/u, '').trim();
    const sep = stripped.match(/^([^：:]{2,26})[：:]\s*(.+)$/);
    items.push(sep ? { tag, title: sep[1].trim(), desc: sep[2].trim() } : { tag, title: stripped.slice(0, 26), desc: stripped.length > 26 ? stripped : '' });
    if (items.length >= 8) break;
  }
  return items;
}

export class UpdateService {
  private info: UpdateInfo = createDefaultUpdateInfo();
  private listeners = new Set<(info: UpdateInfo) => void>();
  private fetchFn: FetchLike;
  private lastFetchAt = 0;

  constructor(fetchFn?: FetchLike) {
    this.fetchFn = fetchFn || ((u, i) => fetch(u, i));
  }

  getInfo(): UpdateInfo { return this.info; }
  onUpdate(cb: (info: UpdateInfo) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  private emit() { for (const cb of this.listeners) cb(this.info); }

  async check(force = false): Promise<UpdateInfo> {
    if (this.info.checking) return this.info;
    if (!force && this.lastFetchAt && Date.now() - this.lastFetchAt < 30 * 60_000) return this.info;
    this.info = { ...this.info, checking: true, error: null };
    this.emit();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await this.fetchFn(RELEASES_API_URL, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `ClashDock/${APP_VERSION}` },
        signal: ctrl.signal
      });
      if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
      const rawList = (await res.json()) as any[];
      const map = new Map<string, ReleaseNote>(EMBEDDED_RELEASES.map(r => [normalizeVersion(r.version), { ...r }]));
      for (const rel of Array.isArray(rawList) ? rawList : []) {
        if (!rel || rel.draft) continue;
        const ver = normalizeVersion(rel.tag_name || rel.name || '');
        if (!ver) continue;
        const assets = Array.isArray(rel.assets) ? rel.assets : [];
        const setup = assets.find((a: any) => /Setup.*\.exe$/i.test(a?.name || ''));
        const dlUrl = setup?.browser_download_url || rel.html_url || RELEASES_URL;
        const existing = map.get(ver);
        if (existing) {
          map.set(ver, { ...existing, url: rel.html_url || existing.url, downloadUrl: dlUrl });
        } else {
          const parsed = parseReleaseBody(rel.body || '');
          const head = String(rel.name || '').replace(/^ClashDock\s*v?[\d.]+\s*[-—·:]?\s*/i, '').trim() || `ClashDock v${ver}`;
          map.set(ver, {
            version: ver,
            date: String(rel.published_at || '').slice(0, 10) || '最新',
            headline: head,
            url: rel.html_url || RELEASES_URL,
            downloadUrl: dlUrl,
            isRemoteOnly: true,
            items: parsed.length ? parsed : [{ tag: 'feat', title: '新版本发布', desc: '点击下方按钮前往 GitHub 查看完整更新说明并下载安装包。' }]
          });
        }
      }
      const releases = Array.from(map.values()).sort((a, b) => compareVersions(b.version, a.version));
      const latestVersion = releases[0]?.version || APP_VERSION;
      this.lastFetchAt = Date.now();
      this.info = {
        currentVersion: APP_VERSION,
        latestVersion,
        hasUpdate: compareVersions(latestVersion, APP_VERSION) > 0,
        checking: false,
        checkedAt: this.lastFetchAt,
        error: null,
        releasesUrl: RELEASES_URL,
        releases
      };
    } catch (e: any) {
      this.info = { ...this.info, checking: false, error: e?.name === 'AbortError' ? '检查更新超时，请稍后重试' : (e?.message || '检查更新失败') };
    } finally {
      clearTimeout(timer);
    }
    this.emit();
    return this.info;
  }
}
