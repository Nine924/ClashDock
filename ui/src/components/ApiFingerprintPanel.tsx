import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Fingerprint, Loader2, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import type { CodexApiSnapshot, FingerprintProbeRequest, FingerprintProbeResult } from '@shared/types';

interface Props {
  api: CodexApiSnapshot;
  onProbe: (req: FingerprintProbeRequest) => Promise<FingerprintProbeResult>;
}

const VERDICT_META = {
  pass: { label: '通过 · 指纹吻合', short: '通过', cls: 'ok' },
  warn: { label: '存疑 · 建议核查', short: '存疑', cls: 'warn' },
  fail: { label: '异常 · 疑似掉包', short: '异常', cls: 'danger' }
} as const;

const CHECK_TAG = {
  pass: { label: '通过', cls: 'ok' },
  warn: { label: '存疑', cls: 'warn' },
  fail: { label: '异常', cls: 'danger' },
  info: { label: '参考', cls: 'info' }
} as const;

export function ApiFingerprintPanel({ api, onProbe }: Props) {
  const providers = api.providers || [];
  const defaultProv = api.activeProviderKey !== '__all__' ? api.activeProviderKey : (providers[0]?.key || '');
  const [provKey, setProvKey] = useState(defaultProv);
  useEffect(() => {
    if (api.activeProviderKey !== '__all__') setProvKey(api.activeProviderKey);
    else if (!providers.some(p => p.key === provKey) && providers[0]) setProvKey(providers[0].key);
  }, [api.activeProviderKey, providers.map(p => p.key).join('|')]);

  const target = providers.find(p => p.key === provKey) || providers[0] || null;
  const modelOptions = useMemo(() => {
    const s = new Set<string>();
    if (target?.activeModel) s.add(target.activeModel);
    for (const m of api.modelBreakdown) {
      if (!target || !m.providerKey || m.providerKey === target.key) s.add(m.model);
    }
    return [...s].slice(0, 16);
  }, [target?.key, target?.activeModel, api.modelBreakdown]);

  const [model, setModel] = useState(target?.activeModel || modelOptions[0] || '');
  const [showModels, setShowModels] = useState(false);
  const [typingModel, setTypingModel] = useState(false);
  const comboRef = useRef<HTMLDivElement | null>(null);
  const resRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!model || (target?.activeModel && !modelOptions.includes(model))) {
      setModel(target?.activeModel || modelOptions[0] || '');
    }
  }, [target?.key]);

  useEffect(() => {
    if (!showModels) return;
    const onDoc = (e: MouseEvent) => {
      if (comboRef.current && !comboRef.current.contains(e.target as Node)) setShowModels(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [showModels]);

  const [mode, setMode] = useState<'quick' | 'deep'>('quick');
  const [showTempKey, setShowTempKey] = useState(false);
  const [tempKey, setTempKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<FingerprintProbeResult | null>(null);

  useEffect(() => {
    if (result) resRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [result?.testedAt]);

  const runProbe = async () => {
    setErr(null); setShowModels(false);
    if (!model.trim()) { setErr('请输入或选择要检测的模型 ID'); return; }
    setBusy(true);
    try {
      const res = await onProbe({
        providerKey: target?.key, model: model.trim(), mode,
        tempApiKey: tempKey.trim() || undefined
      });
      setResult(res);
    } catch (e: any) {
      setErr(e?.message || '指纹探针执行失败');
    } finally { setBusy(false); }
  };

  const pf = api.passiveFingerprint;
  const filteredModels = typingModel && model.trim()
    ? modelOptions.filter(m => m.toLowerCase().includes(model.trim().toLowerCase()))
    : modelOptions;
  const displayModels = filteredModels.length ? filteredModels : modelOptions;

  return (
    <div className="api-drawer api-fp-box">
      <div className="api-fp-head">
        <span className="api-mgr-title"><Fingerprint size={12} color="var(--cyan)" /> 模型指纹验真</span>
        {pf && <span className={`api-fp-badge ${VERDICT_META[pf.verdict].cls}`}>被动体检 · {VERDICT_META[pf.verdict].short}</span>}
      </div>
      {pf && pf.notes.length > 0 && (
        <div className="api-fp-passive">
          <div style={{ fontSize: 10, color: 'var(--text-3)', marginBottom: 2 }}>本地日志体检（零请求 · 零费用）</div>
          {pf.notes.map((n, i) => <div key={i} style={{ fontSize: 10.5, color: 'var(--text-2)', lineHeight: 1.4 }}>• {n}</div>)}
        </div>
      )}
      <div className="api-fp-form">
        {providers.length > 1 && api.activeProviderKey === '__all__' && (
          <div className="form-row" style={{ padding: '2px 0' }}>
            <span style={{ fontSize: 11 }}>测试渠道</span>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {providers.map(p => (
                <button key={p.key} type="button" className={`mini-pill ${target?.key === p.key ? 'on' : ''}`} onClick={() => setProvKey(p.key)}>{p.name}</button>
              ))}
            </div>
          </div>
        )}
        <div className="form-row" style={{ padding: '2px 0' }}>
          <span style={{ fontSize: 11 }}>检测模型</span>
          <div className="api-fp-combo" ref={comboRef}>
            <input
              className="api-fp-inp" placeholder="输入或点选模型 ID"
              value={model} onFocus={() => { setTypingModel(false); setShowModels(true); }}
              onChange={e => { setModel(e.target.value); setTypingModel(true); setShowModels(true); }}
            />
            {modelOptions.length > 0 && (
              <button type="button" className="api-fp-caret" title="展开模型列表" onMouseDown={e => { e.preventDefault(); setTypingModel(false); setShowModels(v => !v); }}>
                <ChevronDown size={12} style={{ transform: showModels ? 'rotate(180deg)' : undefined, transition: 'transform 0.16s ease' }} />
              </button>
            )}
            {showModels && displayModels.length > 0 && (
              <div className="api-fp-menu" role="listbox">
                {displayModels.map(opt => (
                  <button
                    key={opt} type="button" role="option" aria-selected={opt === model}
                    className={`api-fp-opt ${opt === model ? 'on' : ''}`}
                    onMouseDown={e => { e.preventDefault(); setModel(opt); setTypingModel(false); setShowModels(false); }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{opt}</span>
                    {opt === model && <Check size={11} style={{ flexShrink: 0 }} />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="form-row" style={{ padding: '2px 0' }}>
          <span style={{ fontSize: 11 }}>探针深度</span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button type="button" className={`mini-pill ${mode === 'quick' ? 'on' : ''}`} onClick={() => setMode('quick')}>快速 (2次)</button>
            <button type="button" className={`mini-pill ${mode === 'deep' ? 'on' : ''}`} onClick={() => setMode('deep')}>深度 (4次)</button>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 2 }}>
          <button type="button" className="mini-pill" style={{ fontSize: 10 }} onClick={() => setShowTempKey(v => !v)}>
            {showTempKey ? '▾ 收起临时 Key' : '▸ 临时测试 Key (不保存)'}
          </button>
          <button type="button" className="mini-pill on" disabled={busy} onClick={() => void runProbe()} style={{ padding: '4px 11px', fontSize: 11 }}>
            {busy ? <><Loader2 size={11} className="spin" /> 探测中…</> : <><Fingerprint size={11} /> 开始验真</>}
          </button>
        </div>
        {showTempKey && (
          <input type="password" className="api-fp-inp" style={{ width: '100%', marginTop: 3 }} placeholder="留空则用渠道已配 Key；填写则仅本次探测、不落盘" value={tempKey} onChange={e => setTempKey(e.target.value)} />
        )}
        <div style={{ fontSize: 9.5, color: 'var(--text-3)', lineHeight: 1.4 }}>
          纯手动触发：点击后发 {mode === 'deep' ? '4' : '2'} 次极短对话（约 ¥{mode === 'deep' ? '0.005~0.015' : '0.0005~0.002'}），中转站会记录此次调用。
        </div>
      </div>
      {err && <div className="alert-pill danger" style={{ fontSize: 10.5, padding: '6px 9px' }}><XCircle size={12} style={{ flexShrink: 0 }} /><span>{err}</span></div>}
      {result && (
        <div ref={resRef} className={`api-fp-res ${VERDICT_META[result.verdict].cls}`}>
          <div className={`api-fp-banner ${VERDICT_META[result.verdict].cls}`}>
            <span className="api-fp-banner-ic">
              {result.verdict === 'pass' ? <ShieldCheck size={18} /> : result.verdict === 'warn' ? <ShieldAlert size={18} /> : <XCircle size={18} />}
            </span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="api-fp-banner-title">{VERDICT_META[result.verdict].label}</div>
              <div className="api-fp-banner-sub">{result.headline}</div>
            </div>
          </div>
          <div className="api-fp-metrics tabular">
            <span className="api-fp-chip">实返: <b>{result.returnedModel || '未回传'}</b></span>
            <span className="api-fp-chip">延迟 {result.latencyMs}ms</span>
            {result.tps && <span className="api-fp-chip">速度 {result.tps} t/s</span>}
            <span className="api-fp-chip">消耗 {result.estTokens} tok</span>
          </div>
          {result.checks.length > 0 && (
            <div className="api-fp-checks">
              {result.checks.map(c => (
                <div key={c.id} className={`api-fp-check-row ${CHECK_TAG[c.status].cls}`}>
                  <span className={`api-fp-tag ${CHECK_TAG[c.status].cls}`}>{CHECK_TAG[c.status].label}</span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-1)' }}>{c.label}</div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-2)', marginTop: 1 }}>{c.summary}</div>
                    {c.detail && <div style={{ fontSize: 9.5, color: 'var(--text-3)', marginTop: 1 }}>{c.detail}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div style={{ fontSize: 9.5, color: 'var(--text-3)' }}>接口 {result.endpointUsed} · 协议元数据 + 差分分词 + 能力探针综合研判，仅供参考</div>
        </div>
      )}
    </div>
  );
}
