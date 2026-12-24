import React, { useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { ApiProviderSettings, ApiProviderSummary, CodexApiSnapshot, CustomApiProviderConfig, MonitorConfig } from '@shared/types';

interface Props {
  api: CodexApiSnapshot;
  config: MonitorConfig;
  onUpdateConfig: (patch: Partial<MonitorConfig>) => Promise<void>;
  onUnbindKey?: (providerKey?: string) => Promise<void>;
}

export function CodexApiManager({ api, config, onUpdateConfig, onUnbindKey }: Props) {
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [ratio, setRatio] = useState('');
  const [cnyRate, setCnyRate] = useState('');
  const [matchIds, setMatchIds] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const list = api.providers || [];
  const hidden = api.hiddenProviders || [];

  const handleAdd = async () => {
    setErr(null);
    let rawUrl = baseUrl.trim();
    if (!rawUrl) { setErr('请填写接口地址 (Base URL)'); return; }
    if (!/^https?:\/\//i.test(rawUrl)) rawUrl = `https://${rawUrl}`;
    let origin = '';
    let host = '';
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad');
      origin = u.origin.toLowerCase();
      host = u.hostname;
    } catch {
      setErr('接口地址格式无效，例如 https://api.example.com/v1');
      return;
    }
    const cleanUrl = rawUrl.replace(/\/+$/, '');
    const ids = matchIds.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean);
    const entry: CustomApiProviderConfig = {
      key: origin,
      name: name.trim() || host,
      baseUrl: cleanUrl,
      ...(ids.length ? { matchIds: ids } : {})
    };
    const nextCustom = [...(config.codexApiCustomProviders || []).filter(c => c.key.toLowerCase() !== origin), entry];
    const nextHidden = (config.codexApiHiddenProviders || []).filter(k => k.toLowerCase() !== origin);
    const rNum = parseFloat(ratio);
    const cNum = parseFloat(cnyRate);
    const curProfiles = config.codexApiProfiles || {};
    const nextProf: ApiProviderSettings = {
      ...(curProfiles[origin] || {}),
      enabled: true,
      ...(Number.isFinite(rNum) && rNum > 0 ? { groupRatio: rNum } : {}),
      ...(Number.isFinite(cNum) && cNum > 0 ? { cnyRate: cNum } : {})
    };
    setBusy(true);
    try {
      await onUpdateConfig({
        codexApiCustomProviders: nextCustom,
        codexApiHiddenProviders: nextHidden,
        codexApiProfiles: { ...curProfiles, [origin]: nextProf },
        codexApiActiveProvider: origin
      });
      setName(''); setBaseUrl(''); setRatio(''); setCnyRate(''); setMatchIds('');
    } catch (e: any) {
      setErr(e?.message || '添加失败');
    } finally { setBusy(false); }
  };

  const handleRemove = async (p: ApiProviderSummary) => {
    const nextCustom = (config.codexApiCustomProviders || []).filter(c => c.key.toLowerCase() !== p.key.toLowerCase());
    const nextHidden = p.isManual
      ? (config.codexApiHiddenProviders || []).filter(k => k.toLowerCase() !== p.key.toLowerCase())
      : Array.from(new Set([...(config.codexApiHiddenProviders || []), p.key]));
    const nextProfiles = { ...(config.codexApiProfiles || {}) };
    if (p.isManual) delete nextProfiles[p.key];
    const remaining = list.filter(x => x.key !== p.key);
    const nextActive = config.codexApiActiveProvider === p.key ? (remaining[0]?.key || '') : config.codexApiActiveProvider;
    if (p.isManual && p.keySource === 'vault' && onUnbindKey) await onUnbindKey(p.key).catch(() => {});
    await onUpdateConfig({
      codexApiCustomProviders: nextCustom,
      codexApiHiddenProviders: nextHidden,
      codexApiProfiles: nextProfiles,
      codexApiActiveProvider: nextActive
    });
  };

  const handleRestore = async (key: string) => {
    const nextHidden = (config.codexApiHiddenProviders || []).filter(k => k.toLowerCase() !== key.toLowerCase());
    await onUpdateConfig({ codexApiHiddenProviders: nextHidden, codexApiActiveProvider: key });
  };

  return (
    <div className="api-mgr">
      <div className="api-mgr-title">已监测 API 渠道（{list.length}）</div>
      {list.length === 0 ? (
        <div style={{ fontSize: 10.5, color: 'var(--text-3)', padding: '2px 0' }}>暂无已启用监测的 API 渠道</div>
      ) : (
        <div className="api-mgr-list">
          {list.map(p => (
            <div key={p.key} className="api-mgr-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span className={`api-prov-dot ${p.enabled ? '' : 'off'}`} />
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                  <span className={`api-src-tag ${p.isManual ? 'mixed' : 'codex'}`}>{p.isManual ? '手动' : '自动'}</span>
                </div>
                <div style={{ fontSize: 9.5, color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.origin}</div>
              </div>
              <button
                type="button"
                className="api-mgr-del"
                title={p.isManual ? `删除手动添加的 ${p.name}` : `从监控列表移除 ${p.name}（不删本机软件配置，可随时恢复）`}
                onClick={() => void handleRemove(p)}
              >
                <Trash2 size={11} />
                <span>{p.isManual ? '删除' : '移除'}</span>
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="api-mgr-title" style={{ marginTop: 6 }}>
        <Plus size={11} /> 手动添加 API 渠道
      </div>
      <div className="api-mgr-form">
        <div className="api-mgr-grid">
          <input className="inp" placeholder="名称 (如 我的中转站)" value={name} onChange={e => setName(e.target.value)} />
          <input className="inp" placeholder="关联渠道ID (选填)" title="Codex 或 DSH 配置里的 provider id，用于自动匹配本地会话日志" value={matchIds} onChange={e => setMatchIds(e.target.value)} />
        </div>
        <input className="inp" placeholder="接口地址 * (如 https://api.example.com/v1)" value={baseUrl} onChange={e => setBaseUrl(e.target.value)} />
        <div className="api-mgr-grid">
          <input className="inp tabular" placeholder="倍率 (选填，如 0.2)" value={ratio} onChange={e => setRatio(e.target.value)} />
          <input className="inp tabular" placeholder="换算¥比例 (选填，如 1)" value={cnyRate} onChange={e => setCnyRate(e.target.value)} />
        </div>
        {err && <div className="q-err">{err}</div>}
        <button type="button" className="mini-pill on" disabled={busy} style={{ justifyContent: 'center', padding: '5px 10px' }} onClick={() => void handleAdd()}>
          <Plus size={11} /> {busy ? '添加中…' : '添加并监控'}
        </button>
      </div>

      {hidden.length > 0 && (
        <div style={{ marginTop: 6, paddingTop: 5, borderTop: '1px solid var(--glass-border-soft)' }}>
          <div className="api-mgr-title" style={{ color: 'var(--text-3)' }}>已移除的自动检测渠道（点此恢复）</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 3 }}>
            {hidden.map(h => (
              <button key={h.key} type="button" className="mini-pill" title={`恢复监控 ${h.name} (${h.origin})`} onClick={() => void handleRestore(h.key)}>
                <RotateCcw size={10} /> {h.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
