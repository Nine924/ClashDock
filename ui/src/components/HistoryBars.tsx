import React, { useState } from 'react';
import type { DailyLedgerRow } from '@shared/types';
import { fmtBytes, fmtCny } from '../format';

export function HistoryBars({ rows }: { rows: DailyLedgerRow[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const list = rows.slice(-14);
  if (list.length === 0) {
    return <div style={{ fontSize: 11.5, color: 'var(--text-3)', padding: '16px 0', textAlign: 'center' }}>暂无跨天账单，产生代理流量后自动记录</div>;
  }
  const maxCost = Math.max(0.01, ...list.map(r => r.costCny));
  const active = hoverIdx !== null ? list[hoverIdx] : list[list.length - 1];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-2)', marginBottom: 6 }}>
        <span>{active.date}</span>
        <span className="tabular">{fmtCny(active.costCny, 3)} · {fmtBytes(active.totalBytes)}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 64 }}>
        {list.map((r, i) => {
          const pct = Math.max(8, Math.round((r.costCny / maxCost) * 100));
          const isFocus = (hoverIdx ?? list.length - 1) === i;
          return (
            <div
              key={r.date}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', cursor: 'pointer' }}
            >
              <div style={{
                width: '100%', maxWidth: 18, height: `${pct}%`, borderRadius: '5px 5px 2px 2px',
                background: isFocus ? 'linear-gradient(180deg, var(--cyan), var(--emerald))' : 'rgba(56, 189, 248, 0.32)',
                transition: 'height 0.45s cubic-bezier(0.22,1,0.36,1), background 0.18s ease'
              }} />
              <span style={{ fontSize: 9, color: 'var(--text-3)', marginTop: 3 }}>{r.date.slice(8)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
