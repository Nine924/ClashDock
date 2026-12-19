import React, { useState } from 'react';
import { Check, Edit3, KeyRound, Pin, RefreshCw, Trash2 } from 'lucide-react';
import type { AiAccountQuota, AiQuotaBucket } from '@shared/types';
import { fmtRelTime } from '../format';

export function maskEmailUi(email: string, masked: boolean): string {
  if (!masked) return email;
  const at = email.indexOf('@');
  if (at <= 0) return email;
  const local = email.slice(0, at);
  const keep = local.length <= 2 ? local[0] : `${local.slice(0, 2)}***${local.length > 4 ? local.slice(-1) : ''}`;
  return `${keep}@${email.slice(at + 1)}`;
}

export function fmtCountdown(resetAt: number | null, nowMs: number, estimatedReset?: boolean, remainingPct?: number): string {
  if (estimatedReset) return '预计已重置';
  if (!resetAt) return remainingPct !== undefined && remainingPct >= 99.5 ? '满额待用' : '暂无重置时间';
  const diff = resetAt - nowMs;
  if (diff <= 0) return '预计已重置';
  const mins = Math.floor(diff / 60_000);
  const hrs = Math.floor(mins / 60);
  const days = Math.floor(hrs / 24);
  if (days > 0) return `${days}天${hrs % 24}时后重置`;
  if (hrs > 0) return `${hrs}时${mins % 60}分后重置`;
  return `${Math.max(1, mins)}分后重置`;
}

function fmtClock(resetAt: number | null): string {
  if (!resetAt) return '';
  const d = new Date(resetAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  return ` (${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())})`;
}

function pctTone(pct: number, lowThresh: number): 'ok' | 'warn' | 'danger' {
  if (pct <= Math.max(5, Math.round(lowThresh / 2))) return 'danger';
  if (pct <= lowThresh) return 'warn';
  return 'ok';
}

function QuotaRing({
  sub, b, nowMs, lowThresh, highlight, clickable, emptyHint, onClick
}: {
  sub: string;
  b: AiQuotaBucket | null;
  nowMs: number;
  lowThresh: number;
  highlight?: boolean;
  clickable?: boolean;
  emptyHint?: string;
  onClick?: () => void;
}) {
  const has = Boolean(b);
  const tone = !b ? 'empty' : b.estimatedReset ? 'ok' : pctTone(b.remainingPct, lowThresh);
  const pct = b ? Math.max(0, Math.min(100, b.remainingPct)) : 0;
  const size = 54;
  const stroke = 5.2;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const dash = circ * (1 - pct / 100);
  const resetText = b ? fmtCountdown(b.resetAt, nowMs, b.estimatedReset, b.remainingPct) : (emptyHint || '暂无数据');
  const isResetDone = Boolean(b && (b.estimatedReset || (b.resetAt && b.resetAt <= nowMs)));
  return (
    <div
      className={`q-ring-item ${highlight ? 'bottleneck' : ''} ${clickable ? 'clickable' : ''}`}
      onClick={onClick}
      title={b ? `${sub} · 剩余 ${pct.toFixed(1)}% · ${resetText}${fmtClock(b.resetAt)}` : (emptyHint || '暂无数据')}
    >
      <div className={`q-ring-box ${tone}`}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle className="q-ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
          {has && (
            <circle
              className={`q-ring-arc ${tone}`}
              cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke}
              strokeDasharray={circ} strokeDashoffset={dash}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          )}
        </svg>
        <div className={`q-ring-val tabular ${tone}`}>
          {has ? (<><span>{Math.round(pct)}</span><small>%</small></>) : (<span style={{ fontSize: 12, opacity: 0.55 }}>--</span>)}
        </div>
      </div>
      <div className="q-ring-lbl">{sub}</div>
      <div className={`q-ring-sub tabular ${isResetDone ? 'done' : ''}`}>{resetText}</div>
    </div>
  );
}

interface CardProps {
  account: AiAccountQuota;
  nowMs: number;
  lowThreshold: number;
  privacyMask: boolean;
  manualEnabled: boolean;
  showProviderBadge?: boolean;
  showGeminiPool?: boolean;
  showClaudePool?: boolean;
  onUpdateMeta: (id: string, patch: { alias?: string; pinned?: boolean }) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onOpenBind: (email: string) => void;
  onUnbind: (email: string) => Promise<void>;
  onManualRefresh: (email: string) => Promise<void>;
}

export function QuotaAccountCard(props: CardProps) {
  const { account: a, nowMs, lowThreshold, privacyMask, manualEnabled, showProviderBadge, showGeminiPool = true, showClaudePool = true, onUpdateMeta, onRemove, onOpenBind, onUnbind, onManualRefresh } = props;
  const [editing, setEditing] = useState(false);
  const [aliasDraft, setAliasDraft] = useState(a.alias);
  const [confirmDel, setConfirmDel] = useState(false);
  const [hoverDay, setHoverDay] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const isCodex = a.provider === 'codex';
  const idKey = a.accountKey || a.email;
  const gPool = !isCodex ? (a.pools.find(p => p.poolKey === 'Gemini') || a.pools.find(p => /gemini/i.test(p.poolKey) && !/claude|gpt/i.test(p.poolKey))) : undefined;
  const cPool = !isCodex ? a.pools.find(p => /claude|gpt/i.test(p.poolKey) || /claude|gpt/i.test(p.poolLabel)) : undefined;
  const fc = a.forecast;

  const saveAlias = async () => {
    setEditing(false);
    if (aliasDraft.trim() !== a.alias) await onUpdateMeta(idKey, { alias: aliasDraft.trim() });
  };
  const maxDay = Math.max(10, ...a.daily7d.map(d => d.consumedPct));
  const focusDay = hoverDay !== null ? a.daily7d[hoverDay] : a.daily7d[a.daily7d.length - 1];

  return (
    <div className={`card q-card ${a.isActive ? 'active' : ''}`}>
      <div className="q-card-top">
        <div className="q-id">
          <span className={`q-dot ${a.isActive ? 'live' : ''}`} title={a.isActive ? (isCodex ? '当前 Codex (GPT) 活跃账号' : '当前 Antigravity Desktop 活跃账号') : '历史归档快照'} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
              {showProviderBadge && (
                <span className={`q-prov ${isCodex ? 'codex' : 'agy'}`}>{isCodex ? 'Codex' : 'AGY'}</span>
              )}
              {editing ? (
                <input
                  className="inp" style={{ width: 120, padding: '2px 6px', fontSize: 11.5 }} autoFocus
                  value={aliasDraft} placeholder="备注名 (如主力)"
                  onChange={e => setAliasDraft(e.target.value)}
                  onBlur={() => void saveAlias()}
                  onKeyDown={e => { if (e.key === 'Enter') void saveAlias(); if (e.key === 'Escape') setEditing(false); }}
                />
              ) : (
                <span className="q-name" title={a.alias || a.email}>
                  {a.alias || maskEmailUi(a.email, privacyMask)}
                </span>
              )}
              <span className={`q-tier ${a.tier.toLowerCase()}`}>{a.tier === 'UNKNOWN' ? 'STD' : a.tier}</span>
              <span className={`q-src ${a.isActive ? 'live' : ''}`}>
                {a.isActive ? '活跃' : a.source === 'manual' ? '手动' : '快照'}
              </span>
            </div>
            <div className="q-sub tabular">
              {a.alias ? `${maskEmailUi(a.email, privacyMask)} · ` : ''}{fmtRelTime(a.lastSyncedAt || null)}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
          <button className="q-icon" title="编辑备注别名" onClick={() => { setAliasDraft(a.alias); setEditing(v => !v); }}>
            {editing ? <Check size={12} /> : <Edit3 size={12} />}
          </button>
          <button className={`q-icon ${a.pinned ? 'on' : ''}`} title={a.pinned ? '取消置顶' : '置顶该账号'} onClick={() => void onUpdateMeta(idKey, { pinned: !a.pinned })}>
            <Pin size={12} />
          </button>
          <button
            className={`q-icon ${confirmDel ? 'danger' : ''}`}
            title={confirmDel ? '再次点击确认移除该账号记录' : '移除账号记录'}
            onClick={() => {
              if (!confirmDel) { setConfirmDel(true); setTimeout(() => setConfirmDel(false), 3000); }
              else void onRemove(idKey);
            }}
          ><Trash2 size={12} /></button>
        </div>
      </div>

      {isCodex ? (
        <>
          <div className={a.pools.length > 1 ? 'q-two-groups' : 'q-one-group'}>
            {(a.pools.length ? a.pools : [{ poolKey: 'Codex', poolLabel: 'Codex (GPT)', fiveHour: null, weekly: null }]).map(pool => {
              const items = [pool.fiveHour, pool.weekly].filter((b): b is AiQuotaBucket => Boolean(b));
              return (
                <div key={pool.poolKey} className="q-group-box">
                  <div className="q-col-title">{pool.poolLabel}</div>
                  <div className={`q-group-rings ${items.length <= 1 ? 'single' : ''}`}>
                    {items.length > 0 ? items.map((b, i) => (
                      <QuotaRing
                        key={`${b.window}-${i}`}
                        sub={b.label || (b.window === 'weekly' ? '周额度' : '5h 额度')}
                        b={b} nowMs={nowMs} lowThresh={lowThreshold}
                        highlight={a.primaryBottleneckPct !== null && Math.abs(b.remainingPct - a.primaryBottleneckPct) < 0.2}
                      />
                    )) : (
                      <QuotaRing sub="Codex 额度" b={null} nowMs={nowMs} lowThresh={lowThreshold} emptyHint="请先登录 Codex" />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="q-forecast tabular">
            <div className="q-fc-top">
              <span>{a.tierLabel}{a.workspaceName ? ` · ${a.workspaceName}` : ''}</span>
              <span className="q-fc-rem">
                {a.credits?.unlimited ? '无限额度' : a.credits?.hasCredits && a.credits.balance ? `点数 ${a.credits.balance}` : a.primaryBottleneckPct !== null ? `余量 ${Math.round(a.primaryBottleneckPct)}%` : '--'}
              </span>
            </div>
            <div className="q-fc-sub">
              数据来源：Codex 官方本地服务 (app-server) · 随刷新自动同步最新限额周期
            </div>
          </div>
        </>
      ) : (
        <>
      {(showGeminiPool || showClaudePool) && (
      <div className={showGeminiPool && showClaudePool ? 'q-two-groups' : 'q-one-group'}>
        {showGeminiPool && (
        <div className="q-group-box">
          <div className="q-col-title">Gemini</div>
          <div className="q-group-rings">
            <QuotaRing sub="5h 额度" b={gPool?.fiveHour ?? null} nowMs={nowMs} lowThresh={lowThreshold} highlight={fc?.bottleneckWindow === '5h'} />
            <QuotaRing sub="周额度" b={gPool?.weekly ?? null} nowMs={nowMs} lowThresh={lowThreshold} highlight={fc?.bottleneckWindow === 'weekly'} />
          </div>
        </div>
        )}
        {showClaudePool && (
        <div className="q-group-box">
          <div className="q-col-title">Claude &amp; GPT</div>
          <div className="q-group-rings">
            <QuotaRing sub="5h 额度" b={cPool?.fiveHour ?? null} nowMs={nowMs} lowThresh={lowThreshold} />
            <QuotaRing sub="周额度" b={cPool?.weekly ?? null} nowMs={nowMs} lowThresh={lowThreshold} />
          </div>
        </div>
        )}
      </div>
      )}

      {fc && showGeminiPool && (
        <div className="q-forecast tabular">
          <div className="q-fc-top">
            <span>
              {fc.bottleneckWindow
                ? `瓶颈：Gemini ${fc.bottleneckWindow === 'weekly' ? '周池' : '5h'} (${Math.round(fc.bottleneckPct ?? 0)}%)`
                : '算法待捕获 AGY Gemini 额度'}
            </span>
            <span className="q-fc-rem">
              {fc.remainingRawM !== null ? `≈ 可跑 ${fc.remainingRawM}M 账面 (等效 ${fc.remainingEqM}M)` : '--'}
            </span>
          </div>
          <div className="q-fc-sub">
            缓存 {Math.round(fc.recentHitRate * 100)}% · 思考占输出 {Math.round(fc.recentThinkingShare * 100)}% · 估容 5h≈{fc.cap5hEqM}M / 周≈{fc.capWeeklyEqM}M{fc.calibrationSamples > 0 ? ` · 自校准×${fc.calibrationSamples}` : ''}
          </div>
        </div>
      )}
        </>
      )}

      <div className="q-chart-wrap">
        <div className="q-chart-head tabular">
          <span>近 7 天消耗趋势</span>
          <span>{focusDay ? `${focusDay.date.slice(5)} · 消耗 ${focusDay.consumedPct.toFixed(1)}%` : '--'}</span>
        </div>
        <div className="q-bars">
          {a.daily7d.map((d, idx) => {
            const h = d.consumedPct > 0 ? Math.max(12, Math.round((d.consumedPct / maxDay) * 100)) : 6;
            const on = (hoverDay ?? a.daily7d.length - 1) === idx;
            return (
              <div key={d.date} className="q-bar-col" onMouseEnter={() => setHoverDay(idx)} onMouseLeave={() => setHoverDay(null)}>
                <div className={`q-bar ${d.consumedPct > 0 ? 'has' : ''} ${on ? 'on' : ''}`} style={{ height: `${h}%` }} />
                <span>{d.date.slice(8)}</span>
              </div>
            );
          })}
        </div>
      </div>

      {a.lastError && <div className="q-err">{a.lastError}</div>}

      {manualEnabled && !isCodex && !a.isActive && (
        <div className="q-manual-bar">
          {a.manualCredBound ? (
            <>
              <button className="mini-pill on" disabled={busy} onClick={async () => { setBusy(true); try { await onManualRefresh(a.email); } finally { setBusy(false); } }}>
                <RefreshCw size={10} className={busy ? 'spin' : ''} /> 单次手动刷新
              </button>
              <button className="mini-pill" onClick={() => void onUnbind(a.email)}>解绑凭据</button>
            </>
          ) : (
            <button className="mini-pill" onClick={() => onOpenBind(a.email)}>
              <KeyRound size={10} /> 绑定独立小号凭据 (仅手动)
            </button>
          )}
        </div>
      )}
    </div>
  );
}
