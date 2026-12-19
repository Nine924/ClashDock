import React, { useEffect, useMemo, useState } from 'react';
import { Filter, Search, Trash2, X } from 'lucide-react';
import type { ConnectionItem, RuleItem } from '@shared/types';
import { fmtBytes } from '../format';

interface Props {
  onLoadConnections: () => Promise<ConnectionItem[]>;
  onCloseConn: (id?: string, all?: boolean) => Promise<void>;
  onLoadRules: () => Promise<RuleItem[]>;
}

export function ConnectionsTab({ onLoadConnections, onCloseConn, onLoadRules }: Props) {
  const [sub, setSub] = useState<'conns' | 'rules'>('conns');
  const [q, setQ] = useState('');
  const [proxyOnly, setProxyOnly] = useState(true);
  const [conns, setConns] = useState<ConnectionItem[]>([]);
  const [rules, setRules] = useState<RuleItem[]>([]);

  useEffect(() => {
    if (sub === 'conns') {
      const load = () => void onLoadConnections().then(setConns);
      load();
      const t = setInterval(load, 1500);
      return () => clearInterval(t);
    } else if (rules.length === 0) {
      void onLoadRules().then(setRules);
    }
  }, [sub]);

  const kw = q.trim().toLowerCase();
  const filteredConns = useMemo(() => conns.filter(c => {
    if (proxyOnly && c.isDirect) return false;
    if (!kw) return true;
    return c.host.toLowerCase().includes(kw) || c.process.toLowerCase().includes(kw) || c.chain.toLowerCase().includes(kw);
  }), [conns, proxyOnly, kw]);

  const filteredRules = useMemo(() => rules.filter(r => {
    if (!kw) return true;
    return r.payload.toLowerCase().includes(kw) || r.proxy.toLowerCase().includes(kw) || r.type.toLowerCase().includes(kw);
  }).slice(0, 120), [rules, kw]);

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="card-h" style={{ marginBottom: 0, gap: 6 }}>
        <div style={{ display: 'flex', gap: 4 }}>
          <button className={`mini-pill ${sub === 'conns' ? 'on' : ''}`} onClick={() => setSub('conns')}>连接 ({filteredConns.length})</button>
          <button className={`mini-pill ${sub === 'rules' ? 'on' : ''}`} onClick={() => setSub('rules')}>分流规则 ({rules.length || '…'})</button>
        </div>
        {sub === 'conns' && (
          <div style={{ display: 'flex', gap: 4 }}>
            <button className={`mini-pill ${proxyOnly ? 'on' : ''}`} onClick={() => setProxyOnly(v => !v)} title="只显示走代理的连接">
              <Filter size={10} /> 仅代理
            </button>
            <button className="mini-pill" onClick={() => void onCloseConn(undefined, true).then(() => onLoadConnections().then(setConns))} title="断开全部活跃连接">
              <Trash2 size={10} /> 全断
            </button>
          </div>
        )}
      </div>

      <div style={{ position: 'relative' }}>
        <Search size={12} style={{ position: 'absolute', left: 9, top: 8, color: 'var(--text-3)' }} />
        <input className="inp" style={{ width: '100%', paddingLeft: 26 }} placeholder={sub === 'conns' ? '搜索域名 / 进程 / 节点…' : '搜索规则关键词 (如 openai / google)…'} value={q} onChange={e => setQ(e.target.value)} />
      </div>

      {sub === 'conns' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {filteredConns.length === 0 ? (
            <div style={{ fontSize: 11.5, color: 'var(--text-3)', padding: '14px 0', textAlign: 'center' }}>暂无匹配连接</div>
          ) : filteredConns.slice(0, 60).map(c => (
            <div key={c.id} className="node-row" style={{ cursor: 'default', padding: '6px 8px' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="node-name" style={{ fontWeight: 600 }} title={c.host}>{c.host}</div>
                <div style={{ fontSize: 10, color: 'var(--text-3)', display: 'flex', gap: 6, overflow: 'hidden' }}>
                  {c.process && <span>{c.process}</span>}
                  <span style={{ color: c.isDirect ? 'var(--text-3)' : 'var(--cyan)' }}>{c.chain}</span>
                </div>
              </div>
              <span className="tabular" style={{ fontSize: 10.5, color: 'var(--text-2)' }}>↓{fmtBytes(c.download)}</span>
              <button className="icon-btn" style={{ width: 20, height: 20 }} title="断开此连接" onClick={() => void onCloseConn(c.id).then(() => onLoadConnections().then(setConns))}>
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {filteredRules.map((r, i) => (
            <div key={`${r.type}-${r.payload}-${i}`} style={{ display: 'flex', gap: 6, fontSize: 11, padding: '4px 6px', borderRadius: 8, background: 'var(--glass-inset)' }}>
              <span style={{ color: 'var(--text-3)', minWidth: 82, fontSize: 10 }}>{r.type}</span>
              <span className="node-name" title={r.payload}>{r.payload || '*'}</span>
              <span style={{ color: r.proxy === 'DIRECT' ? 'var(--text-3)' : 'var(--emerald)', fontWeight: 600 }}>{r.proxy}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
