import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, ExternalLink, Palette, RefreshCw, Rocket, Sparkles, Wrench, X, Zap } from 'lucide-react';
import { compareVersions } from '@shared/changelog';
import type { ReleaseChangeTag, UpdateInfo } from '@shared/types';
import { fmtRelTime } from '../format';

interface Props {
  updateInfo: UpdateInfo;
  isFirstOpen: boolean;
  onClose: () => void;
  onCheckUpdates?: () => Promise<void>;
  onOpenUrl: (url: string) => void;
}

const TAG_META: Record<ReleaseChangeTag, { label: string; Icon: React.ComponentType<{ size?: number }> }> = {
  feat: { label: '新功能', Icon: Sparkles },
  ui: { label: '视觉体验', Icon: Palette },
  perf: { label: '优化', Icon: Zap },
  fix: { label: '修复', Icon: Wrench }
};

export function ReleaseNotesModal({ updateInfo, isFirstOpen, onClose, onCheckUpdates, onOpenUrl }: Props) {
  const releases = updateInfo.releases;
  const preferred = updateInfo.hasUpdate ? updateInfo.latestVersion : updateInfo.currentVersion;
  const [selectedVer, setSelectedVer] = useState<string>(() =>
    releases.some(r => r.version === preferred) ? preferred : (releases[0]?.version || updateInfo.currentVersion)
  );

  useEffect(() => {
    if (updateInfo.hasUpdate) setSelectedVer(updateInfo.latestVersion);
  }, [updateInfo.hasUpdate, updateInfo.latestVersion]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const current = releases.find(r => r.version === selectedVer) || releases[0];
  if (!current) return null;
  const cmp = compareVersions(current.version, updateInfo.currentVersion);
  const isNewer = cmp > 0;
  const isInstalled = cmp === 0;

  return (
    <div className="rn-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="rn-sheet" role="dialog" aria-modal="true" aria-label="ClashDock 更新公告">
        <div className={`rn-hero ${isNewer ? 'has-new' : ''}`}>
          <div className="rn-hero-top">
            <div className="rn-emblem">
              {isNewer ? <Rocket size={17} /> : <Sparkles size={17} />}
            </div>
            <div className="rn-hero-meta">
              <span className="rn-eyebrow">{isNewer ? 'UPDATE AVAILABLE · 发现新版本' : "WHAT'S NEW · 更新公告"}</span>
              <div className="rn-title-row">
                <span className="rn-title tabular">ClashDock v{current.version}</span>
                <span className={`rn-status ${isNewer ? 'new' : isInstalled ? 'cur' : ''}`}>
                  {isNewer ? '可更新' : isInstalled ? '当前版本' : '历史版本'}
                </span>
              </div>
            </div>
            <div className="rn-hero-acts">
              {onCheckUpdates && (
                <button className="rn-icon-btn" onClick={() => void onCheckUpdates()} disabled={updateInfo.checking} title="立即检查 GitHub 最新版本">
                  <RefreshCw size={13} className={updateInfo.checking ? 'spin' : ''} />
                </button>
              )}
              <button className="rn-icon-btn" onClick={onClose} title="关闭公告"><X size={14} /></button>
            </div>
          </div>
          <div className="rn-headline">{current.headline}</div>
          <div className="rn-sub-row">
            <span className="rn-summary">{current.summary || '点击下方版本标签可随时回看历代更新记录。'}</span>
            <span className="rn-date tabular">{current.date}</span>
          </div>
        </div>

        <div className="rn-versions" role="tablist" aria-label="版本历史">
          {releases.map(r => {
            const c = compareVersions(r.version, updateInfo.currentVersion);
            const active = r.version === current.version;
            return (
              <button
                key={r.version}
                type="button"
                role="tab"
                aria-selected={active}
                className={`rn-ver-pill tabular ${active ? 'on' : ''} ${c > 0 ? 'new' : ''}`}
                onClick={() => setSelectedVer(r.version)}
              >
                {c > 0 && <span className="rn-ver-dot" />}
                <span>v{r.version}</span>
                {c === 0 && <span className="rn-ver-tag">当前</span>}
              </button>
            );
          })}
        </div>

        <div className="rn-body" key={current.version}>
          {updateInfo.error && (
            <div className="rn-err">在线检测未连上 GitHub（{updateInfo.error}），当前展示内置更新日志</div>
          )}
          <div className="rn-list">
            {current.items.map((item, idx) => {
              const meta = TAG_META[item.tag] || TAG_META.feat;
              const Icon = meta.Icon;
              return (
                <div key={`${item.title}-${idx}`} className="rn-item" style={{ animationDelay: `${idx * 0.045}s` }}>
                  <div className={`rn-ic ${item.tag}`}><Icon size={14} /></div>
                  <div className="rn-item-body">
                    <div className="rn-item-head">
                      <span className="rn-item-title">{item.title}</span>
                      <span className={`rn-tag ${item.tag}`}>{meta.label}</span>
                    </div>
                    {item.desc && <div className="rn-item-desc">{item.desc}</div>}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="rn-meta-foot tabular">
            <span>
              {updateInfo.hasUpdate
                ? `发现新版本 v${updateInfo.latestVersion}（当前 v${updateInfo.currentVersion}）`
                : <><CheckCircle2 size={11} style={{ verticalAlign: '-1.5px', marginRight: 4, color: 'var(--emerald)' }} />当前已是最新 v{updateInfo.currentVersion}</>}
            </span>
            <span>{updateInfo.checkedAt ? `检查于 ${fmtRelTime(updateInfo.checkedAt)}` : '离线内置日志'}</span>
          </div>
        </div>

        <div className="rn-foot">
          <button
            type="button"
            className="rn-btn-sec"
            onClick={() => onOpenUrl(isNewer ? updateInfo.releasesUrl : (current.url || updateInfo.releasesUrl))}
          >
            GitHub 版本页 <ExternalLink size={11} />
          </button>
          {isNewer ? (
            <button
              type="button"
              className="rn-btn-pri"
              onClick={() => onOpenUrl(current.downloadUrl || current.url || updateInfo.releasesUrl)}
            >
              <Download size={13} /> 前往下载 v{current.version} <ExternalLink size={11} />
            </button>
          ) : (
            <button type="button" className="rn-btn-pri" onClick={onClose}>
              {isFirstOpen ? '知道了，开始使用' : '完成'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
