import React, { useEffect, useState } from 'react';
import { CalendarDays, Copy, Check } from 'lucide-react';
import type { DailyLedgerRow, DayDetailResp } from '@shared/types';
import { fmtBytes, fmtCny } from '../format';

interface Props {
  fallbackRows: DailyLedgerRow[];
  onLoadHistory: (days: number) => Promise<DailyLedgerRow[]>;
  onLoadDayDetail: (date: string) => Promise<DayDetailResp>;
}

export function HistoryTab({ fallbackRows, onLoadHistory, onLoadDayDetail }: Props) {
  const [range, setRange] = useState<7 | 30 | 365>(30);
  const [rows, setRows] = useState<DailyLedgerRow[]>(fallbackRows);
  const [selDate, setSelDate] = useState<string | null>(null);
  const [detail, setDetail] = useState<DayDetailResp | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void onLoadHistory(range).then(r => setRows(r.length ? r : fallbackRows));
  }, [range, fallbackRows.length]);

  const list = [...rows].reverse();
  const totalCost = list.reduce((s, r) => s + r.costCny, 0);
  const totalBytes = list.reduce((s, r) => s + r.totalBytes, 0);
  const avgCost = list.length ? totalCost / list.length : 0;

  const openDay = async (date: string) => {
    if (selDate === date) { setSelDate(null); return; }
    setSelDate(date);
    setDetail(null);
    setDetail(await onLoadDayDetail(date));
  };

  const copyCsv = () => {
    const header = '日期,上传(Bytes),下载(Bytes),总流量(MB),花费(CNY),收盘余额(CNY)';
    const body = list.map(r => `${r.date},${r.uploadBytes},${r.downloadBytes},${(r.totalBytes / 1048576).toFixed(2)},${r.costCny.toFixed(4)},${r.endBalanceCny ?? ''}`);
    void navigator.clipboard?.writeText([header, ...body].join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="card" style={{ padding: '10px 12px' }}>
        <div className="card-h" style={{ marginBottom: 8 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><CalendarDays size={13} /> 历史账单</span>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            {([7, 30, 365] as const).map(d => (
              <button key={d} className={`mini-pill ${range === d ? 'on' : ''}`} onClick={() => setRange(d)}>
                {d === 365 ? '全部' : `${d}天`}
              </button>
            ))}
            <button className="mini-pill" onClick={copyCsv} title="复制 CSV 账单">
              {copied ? <Check size={11} /> : <Copy size={11} />}
            </button>
          </div>
        </div>
        <div className="kpi-grid" style={{ gap: 6 }}>
          <div className="kpi" style={{ padding: 8 }}><div className="kpi-k">区间花费</div><div className="kpi-v tabular" style={{ fontSize: 13.5, color: 'var(--cyan)' }}>{fmtCny(totalCost, 2)}</div></div>
          <div className="kpi" style={{ padding: 8 }}><div className="kpi-k">区间流量</div><div className="kpi-v tabular" style={{ fontSize: 13.5 }}>{fmtBytes(totalBytes)}</div></div>
          <div className="kpi" style={{ padding: 8 }}><div className="kpi-k">日均花费</div><div className="kpi-v tabular" style={{ fontSize: 13.5, color: 'var(--emerald)' }}>{fmtCny(avgCost, 3)}</div></div>
        </div>
      </div>

      <div className="card" style={{ padding: '10px 11px' }}>
        <div className="card-h" style={{ marginBottom: 6 }}>
          <span>每日记录（点击查分节点明细）</span><span>{list.length} 天</span>
        </div>
        {list.length === 0 ? (
          <div style={{ fontSize: 11.5, color: 'var(--text-3)', padding: '14px 0', textAlign: 'center' }}>暂无历史账单记录</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {list.map(r => (
              <div key={r.date}>
                <div className={`node-row ${selDate === r.date ? 'cur' : ''}`} onClick={() => void openDay(r.date)}>
                  <span className="tabular" style={{ fontWeight: 600, minWidth: 78 }}>{r.date}</span>
                  <span className="tabular" style={{ flex: 1, fontSize: 11, color: 'var(--text-3)' }}>{fmtBytes(r.totalBytes)}</span>
                  {r.endBalanceCny !== null && <span className="tabular" style={{ fontSize: 10.5, color: 'var(--text-3)' }}>余¥{r.endBalanceCny.toFixed(2)}</span>}
                  <span className="tabular" style={{ fontWeight: 700, color: 'var(--cyan)', minWidth: 54, textAlign: 'right' }}>{fmtCny(r.costCny, 3)}</span>
                </div>
                {selDate === r.date && (
                  <div style={{ padding: '6px 10px 8px 14px', fontSize: 11, color: 'var(--text-2)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div className="tabular" style={{ color: 'var(--text-3)' }}>上传 {fmtBytes(r.uploadBytes)} · 下载 {fmtBytes(r.downloadBytes)}</div>
                    {!detail ? <span>加载中…</span> : detail.nodes.length === 0 ? <span>无节点明细</span> : detail.nodes.map(n => (
                      <div key={n.node} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <span className="node-name">{n.node}</span>
                        <span className="tabular" style={{ color: 'var(--text-3)' }}>{fmtBytes(n.totalBytes)}</span>
                        <span className="tabular" style={{ color: 'var(--emerald)', minWidth: 48, textAlign: 'right' }}>{fmtCny(n.costCny, 3)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
