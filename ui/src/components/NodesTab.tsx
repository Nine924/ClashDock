import React, { useMemo, useState } from 'react';
import { ArrowDownWideNarrow, Check, ChevronLeft, ChevronRight, CloudDownload, Lock, Pencil, Plus, ShieldCheck, Sparkles, Star, Zap } from 'lucide-react';
import type { MonitorConfig, MonitorSnapshot } from '@shared/types';
import { getAvailableRegions, sortNodesByRegionPolicy } from '@shared/region';
import { fmtBytes, fmtCny } from '../format';

interface Props {
  snap: MonitorSnapshot;
  onSelectNode: (node: string) => Promise<void>;
  onOverridePrice: (node: string, price: number | null) => Promise<void>;
  onTestDelays: () => Promise<void>;
  onSmartSelect: (retest?: boolean) => Promise<void>;
  onProbePurity: (force?: boolean) => Promise<void>;
  onUpdateConfig: (patch: Partial<MonitorConfig>) => Promise<void>;
  onUpdateNodes: () => Promise<void>;
  onSwitchProfile: (uid: string) => Promise<void>;
  onImportProfile: (name: string, url: string) => Promise<void>;
}

export function NodesTab({ snap, onSelectNode, onOverridePrice, onTestDelays, onSmartSelect, onProbePurity, onUpdateConfig, onUpdateNodes, onSwitchProfile, onImportProfile }: Props) {
  const [sortBy, setSortBy] = useState<'region' | 'price' | 'delay' | 'default'>('region');
  const [smartBusy, setSmartBusy] = useState(false);
  const [editNode, setEditNode] = useState<string | null>(null);
  const [editVal, setEditVal] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [impName, setImpName] = useState('');
  const [impUrl, setImpUrl] = useState('');
  const [importing, setImporting] = useState(false);

  const usageMap = useMemo(() => {
    const m = new Map<string, { bytes: number; cost: number }>();
    for (const u of snap.nodeBreakdown) m.set(u.node, { bytes: u.totalBytes, cost: u.costCny });
    return m;
  }, [snap.nodeBreakdown]);

  const regions = useMemo(
    () => getAvailableRegions(snap.allNodes, snap.config.regionOrder || []),
    [snap.allNodes, snap.config.regionOrder]
  );

  const moveRegion = (idx: number, delta: number) => {
    const next = regions.map(r => r.code);
    const target = idx + delta;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    void onUpdateConfig({ regionOrder: next });
  };

  const nodes = useMemo(() => {
    if (sortBy === 'region') return sortNodesByRegionPolicy(snap.allNodes, snap.config.regionOrder || [], snap.config.preferHighPurityIp ?? true);
    const list = [...snap.allNodes];
    if (sortBy === 'price') list.sort((a, b) => a.pricePerGb - b.pricePerGb);
    else if (sortBy === 'delay') {
      const rank = (ms?: number | null) => (typeof ms === 'number' && ms > 0 ? ms : ms === -1 ? 99998 : 99999);
      list.sort((a, b) => rank(a.delayMs) - rank(b.delayMs));
    }
    return list;
  }, [snap.allNodes, snap.config.regionOrder, sortBy]);

  const cycleSort = () => setSortBy(s => (s === 'region' ? 'price' : s === 'price' ? 'delay' : s === 'delay' ? 'default' : 'region'));
  const sortLabel = sortBy === 'region' ? '按地区' : sortBy === 'price' ? '低价' : sortBy === 'delay' ? '低延迟' : '原始';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="card" style={{ padding: '8px 11px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <select className="inp" style={{ flex: 1 }} value={snap.activeProfileUid} onChange={e => void onSwitchProfile(e.target.value)}>
            {snap.profiles.map(p => <option key={p.uid} value={p.uid}>{p.name}</option>)}
            {snap.profiles.length === 0 && <option value="">{snap.profileName}</option>}
          </select>
          <button className="mini-pill" onClick={() => setShowImport(v => !v)} title="导入新订阅链接">
            <Plus size={11} /> 导入订阅
          </button>
        </div>
        {showImport && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <input className="inp" style={{ width: '100%' }} placeholder="订阅名称（如：备用机场）" value={impName} onChange={e => setImpName(e.target.value)} />
            <input className="inp" style={{ width: '100%' }} placeholder="粘贴 Clash 订阅链接 (https://...)" value={impUrl} onChange={e => setImpUrl(e.target.value)} />
            <button className="btn-primary" style={{ padding: 6 }} disabled={importing} onClick={async () => {
              if (!impUrl.trim()) return;
              setImporting(true);
              try { await onImportProfile(impName, impUrl); setImpName(''); setImpUrl(''); setShowImport(false); }
              finally { setImporting(false); }
            }}>{importing ? '正在拉取导入…' : '确认导入并切换'}</button>
          </div>
        )}
      </div>
      <div className="card" style={{ padding: '9px 11px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="card-h" style={{ marginBottom: 0 }}>
          <span>默认节点与纯净度策略</span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className="mini-pill"
              disabled={snap.probingPurity || smartBusy}
              onClick={() => void onProbePurity(true)}
              title="通过 ip.net.coffee 检测目标地区可用节点的 IP 纯净度"
            >
              <ShieldCheck size={11} className={snap.probingPurity ? 'zap-pulse' : ''} /> {snap.probingPurity ? '检测中' : '测纯净度'}
            </button>
            <button
              className="mini-pill on"
              disabled={smartBusy || snap.testingDelays || snap.probingPurity}
              onClick={async () => { setSmartBusy(true); try { await onSmartSelect(true); } finally { setSmartBusy(false); } }}
              title="测速 + ip.net.coffee 纯净度评分，优先复用已用过的最纯净 IP"
            >
              <Sparkles size={11} className={smartBusy ? 'zap-pulse' : ''} /> {smartBusy ? '优选中' : '智能优选'}
            </button>
          </div>
        </div>
        <div className="form-row" style={{ padding: '2px 0' }}>
          <span style={{ fontSize: 11.5, color: 'var(--text-2)' }}>固定锁定地区</span>
          <select
            className="inp"
            style={{ width: 200, fontSize: 11.5 }}
            value={snap.config.lockRegion || ''}
            onChange={e => {
              const code = e.target.value;
              const nextOrder = code ? [code, ...regions.map(r => r.code).filter(c => c !== code)] : (snap.config.regionOrder || []);
              void onUpdateConfig({ lockRegion: code, regionOrder: nextOrder });
            }}
          >
            <option value="">不锁定（按地区顺序顺延）</option>
            {regions.map(r => <option key={r.code} value={r.code}>🔒 仅选 {r.flag} {r.label}</option>)}
          </select>
        </div>
        <div className="form-row" style={{ padding: '2px 0' }}>
          <span style={{ fontSize: 11.5, color: 'var(--text-2)' }}>IP 纯净度优先 (ip.net.coffee)</span>
          <button
            type="button" role="switch" aria-checked={snap.config.preferHighPurityIp ?? true}
            className={`ios-switch sm ${(snap.config.preferHighPurityIp ?? true) ? 'on' : ''}`}
            onClick={() => void onUpdateConfig({ preferHighPurityIp: !(snap.config.preferHighPurityIp ?? true) })}
          ><span className="ios-switch-thumb" /></button>
        </div>
        <div className="form-row" style={{ padding: '2px 0' }}>
          <span style={{ fontSize: 11.5, color: 'var(--text-2)' }}>节点不可用自动更新订阅</span>
          <button
            type="button" role="switch" aria-checked={snap.config.autoUpdateOnSingleTimeout ?? true}
            className={`ios-switch sm ${(snap.config.autoUpdateOnSingleTimeout ?? true) ? 'on' : ''}`}
            onClick={() => void onUpdateConfig({ autoUpdateOnSingleTimeout: !(snap.config.autoUpdateOnSingleTimeout ?? true), autoRecoverOnTimeout: true })}
          ><span className="ios-switch-thumb" /></button>
        </div>
        <div className="form-row" style={{ padding: '2px 0' }}>
          <span style={{ fontSize: 11.5, color: 'var(--text-2)' }}>默认节点</span>
          <select
            className="inp"
            style={{ width: 200, fontSize: 11.5 }}
            value={snap.config.defaultNode || ''}
            onChange={e => void onUpdateConfig({ defaultNode: e.target.value })}
          >
            <option value="">自动按地区顺序选优（推荐）</option>
            {snap.allNodes.map(n => <option key={n.name} value={n.name}>{n.name}</option>)}
          </select>
        </div>
        {regions.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {regions.map((r, i) => {
              const locked = snap.config.lockRegion === r.code;
              return (
                <span key={r.code} className="region-chip" style={locked ? { borderColor: 'rgba(56,189,248,0.65)', background: 'rgba(56,189,248,0.18)' } : undefined} title={`地区优先级 #${i + 1}：点击左右箭头调序`}>
                  {locked ? <Lock size={9.5} color="var(--cyan)" /> : <span style={{ color: 'var(--text-3)', fontSize: 9.5 }}>{i + 1}.</span>}
                  <span>{r.flag}{r.label}</span>
                  <button disabled={i === 0} onClick={() => moveRegion(i, -1)} aria-label="前移"><ChevronLeft size={11} /></button>
                  <button disabled={i === regions.length - 1} onClick={() => moveRegion(i, 1)} aria-label="后移"><ChevronRight size={11} /></button>
                </span>
              );
            })}
          </div>
        )}
        <div style={{ fontSize: 10, color: 'var(--text-3)' }}>
          {snap.config.lockRegion
            ? '已固定地区：优先满足 Google 纯净达标(≥75)，达标后价格优先并复用已用纯净 IP，超时自动更新订阅重试'
            : '优先满足 Google 纯净达标(≥75)，达标后价格优先、延迟次要；超时自动顺延或更新订阅重试'}
        </div>
      </div>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="card-h" style={{ marginBottom: 2, gap: 6 }}>
        <span>节点 ({nodes.length})</span>
        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <button className="mini-pill" onClick={() => void onTestDelays()} title="测试所有节点延迟">
            <Zap size={11} className={snap.testingDelays ? 'zap-pulse' : ''} /> {snap.testingDelays ? '测速中' : '测速'}
          </button>
          <button className="mini-pill" onClick={() => void onUpdateNodes()} title="拉取最新订阅节点并热重载">
            <CloudDownload size={11} className={snap.updatingNodes ? 'cloud-bob' : ''} /> {snap.updatingNodes ? '更新中' : '更新节点'}
          </button>
          <button className="mini-pill" onClick={cycleSort} title="切换排序方式">
            <ArrowDownWideNarrow size={11} /> {sortLabel}
          </button>
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {nodes.map(n => {
          const isCur = n.name === snap.currentNode;
          const u = usageMap.get(n.name);
          const isEditing = editNode === n.name;
          return (
            <div key={n.name} className={`node-row ${isCur ? 'cur' : ''}`} onClick={() => !isEditing && void onSelectNode(n.name)}>
              <span style={{ width: 14, color: 'var(--cyan)', flex: '0 0 14px' }}>{isCur ? <Check size={13} /> : null}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="node-name">{n.name}</div>
                {u && <div style={{ fontSize: 10, color: 'var(--text-3)' }} className="tabular">今日 {fmtBytes(u.bytes)} · {fmtCny(u.cost, 3)}</div>}
              </div>
              {isEditing ? (
                <div style={{ display: 'flex', gap: 4 }} onClick={e => e.stopPropagation()}>
                  <input className="inp tabular" style={{ width: 58, padding: '2px 5px' }} value={editVal} onChange={e => setEditVal(e.target.value)} autoFocus />
                  <button className="cap-price" style={{ cursor: 'pointer' }} onClick={() => {
                    const num = parseFloat(editVal);
                    void onOverridePrice(n.name, Number.isFinite(num) ? num : null);
                    setEditNode(null);
                  }}>存</button>
                </div>
              ) : (
                <>
                  {typeof n.purityScore === 'number' && (
                    <span
                      className="tabular"
                      title={`${n.exitIp || ''} · ip.net.coffee 纯净度 ${n.purityScore} (${n.purityLabel || ''})${n.usedBefore ? ' · 之前使用过（优先复用）' : ''}`}
                      style={{
                        fontSize: 9.5, fontWeight: 700, padding: '1px 5px', borderRadius: 99,
                        background: n.usedBefore ? 'rgba(56,189,248,0.18)' : 'rgba(255,255,255,0.08)',
                        border: n.usedBefore ? '1px solid rgba(56,189,248,0.45)' : '1px solid transparent',
                        color: n.purityScore >= 80 ? 'var(--emerald)' : n.purityScore >= 60 ? 'var(--cyan)' : 'var(--amber)'
                      }}
                    >
                      纯{n.purityScore}{n.usedBefore ? '·用' : ''}
                    </span>
                  )}
                  {typeof n.delayMs === 'number' && (
                    <span className="tabular" style={{ fontSize: 10, fontWeight: 600, color: n.delayMs <= 0 ? 'var(--rose)' : n.delayMs < 150 ? 'var(--emerald)' : n.delayMs < 350 ? 'var(--amber)' : 'var(--rose)' }}>
                      {n.delayMs <= 0 ? '超时' : `${n.delayMs}ms`}
                    </span>
                  )}
                  <span className={`cap-price tabular ${n.isHighPrice ? 'high' : ''}`}>
                    ¥{n.pricePerGb.toFixed(2)}/G{n.isOverride ? '*' : ''}
                  </span>
                  <button
                    className="icon-btn"
                    style={{ width: 22, height: 22, color: snap.config.defaultNode === n.name ? 'var(--amber)' : undefined }}
                    title={snap.config.defaultNode === n.name ? '当前默认节点（点此取消，改为按地区自动选优）' : '设为默认节点'}
                    onClick={e => {
                      e.stopPropagation();
                      void onUpdateConfig({ defaultNode: snap.config.defaultNode === n.name ? '' : n.name });
                    }}
                  ><Star size={11} fill={snap.config.defaultNode === n.name ? 'currentColor' : 'none'} /></button>
                  <button className="icon-btn" style={{ width: 22, height: 22 }} title="自定义该节点单价" onClick={e => {
                    e.stopPropagation();
                    setEditNode(n.name);
                    setEditVal(String(n.pricePerGb));
                  }}><Pencil size={11} /></button>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
    </div>
  );
}
