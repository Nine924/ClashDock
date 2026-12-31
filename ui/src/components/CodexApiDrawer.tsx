import React, { useEffect, useState } from 'react';
import type { ApiProviderSettings, CodexApiSnapshot, MonitorConfig } from '@shared/types';
import { resolveApiDisplayUnit } from '../format';
import { CodexApiManager } from './CodexApiManager';

interface Props {
  api: CodexApiSnapshot;
  config: MonitorConfig;
  initialTab?: 'config' | 'manage';
  onUpdateConfig: (patch: Partial<MonitorConfig>) => Promise<void>;
  onBindKey: (apiKey: string, providerKey?: string) => Promise<void>;
  onUnbindKey: (providerKey?: string) => Promise<void>;
}

export function CodexApiDrawer({ api, config, initialTab = 'config', onUpdateConfig, onBindKey, onUnbindKey }: Props) {
  const list = api.providers || [];
  const [drawerTab, setDrawerTab] = useState<'config' | 'manage'>(initialTab);
  const [editKey, setEditKey] = useState(api.activeProviderKey !== '__all__' ? api.activeProviderKey : (list[0]?.key || ''));
  useEffect(() => { setDrawerTab(initialTab); }, [initialTab]);
  const [showRemoteAdv, setShowRemoteAdv] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyErr, setKeyErr] = useState<string | null>(null);

  useEffect(() => {
    if (api.activeProviderKey !== '__all__') setEditKey(api.activeProviderKey);
    else if (!list.some(p => p.key === editKey) && list[0]) setEditKey(list[0].key);
  }, [api.activeProviderKey, list.map(p => p.key).join('|')]);

  const target = list.find(p => p.key === editKey) || list[0] || null;
  const prof: ApiProviderSettings = (target && config.codexApiProfiles?.[target.key]) || {};
  const isFirst = Boolean(target && list[0]?.key === target.key);
  const curGroup = prof.group !== undefined ? prof.group : (isFirst ? (config.codexApiGroup || '') : '');
  const curRatio = prof.groupRatio !== undefined ? prof.groupRatio : (prof.group !== undefined ? null : (isFirst ? config.codexApiGroupRatio : null));
  const curCnyRate = prof.cnyRate !== undefined ? prof.cnyRate : (isFirst ? config.codexApiCnyRate : 0);
  const curUnit = resolveApiDisplayUnit(config, api);

  const [ratioDraft, setRatioDraft] = useState(curRatio != null ? String(curRatio) : '');
  const [rateDraft, setRateDraft] = useState(curCnyRate > 0 ? String(curCnyRate) : '');
  const [budgetDraft, setBudgetDraft] = useState(String(config.codexApiDailyBudgetCny || 0));
  const [lowDraft, setLowDraft] = useState(String(config.codexApiLowBalanceUsd ?? 2));

  useEffect(() => { setRatioDraft(curRatio != null ? String(curRatio) : ''); }, [target?.key, curRatio]);
  useEffect(() => { setRateDraft(curCnyRate > 0 ? String(curCnyRate) : ''); }, [target?.key, curCnyRate]);
  useEffect(() => { setBudgetDraft(String(config.codexApiDailyBudgetCny || 0)); }, [config.codexApiDailyBudgetCny]);

  const patchProfile = (patch: Partial<ApiProviderSettings>) => {
    if (!target) return Promise.resolve();
    const curAll = config.codexApiProfiles || {};
    const next = { ...curAll, [target.key]: { ...(curAll[target.key] || {}), ...patch } };
    return onUpdateConfig({ codexApiProfiles: next });
  };

  const saveKey = async () => {
    setKeyErr(null);
    if (!keyDraft.trim()) { setKeyErr('请输入 API Key'); return; }
    setKeyBusy(true);
    try {
      await onBindKey(keyDraft.trim(), target?.key);
      setKeyDraft('');
    } catch (e: any) {
      setKeyErr(e?.message || '保存失败');
    } finally { setKeyBusy(false); }
  };

  return (
    <div className="api-drawer">
      <div className="api-drawer-tabs">
        <button type="button" className={`mini-pill ${drawerTab === 'config' ? 'on' : ''}`} onClick={() => setDrawerTab('config')}>倍率与换算</button>
        <button type="button" className={`mini-pill ${drawerTab === 'manage' ? 'on' : ''}`} onClick={() => setDrawerTab('manage')}>添加 / 删除 API</button>
      </div>
      {drawerTab === 'manage' ? (
        <CodexApiManager api={api} config={config} onUpdateConfig={onUpdateConfig} onUnbindKey={onUnbindKey} />
      ) : (
        <>
      {list.length > 1 && api.activeProviderKey === '__all__' && (
        <div className="form-row">
          <span>正在配置 API</span>
          <select className="inp" style={{ width: 165, fontSize: 11 }} value={target?.key || ''} onChange={e => setEditKey(e.target.value)}>
            {list.map(p => <option key={p.key} value={p.key}>{p.name}</option>)}
          </select>
        </div>
      )}
      {target && (
        <div className="form-row">
          <span>监测 {target.name}（计入总账单）</span>
          <button
            type="button" role="switch" aria-checked={target.enabled}
            className={`ios-switch sm ${target.enabled ? 'on' : ''}`}
            onClick={() => void patchProfile({ enabled: !target.enabled })}
          ><span className="ios-switch-thumb" /></button>
        </div>
      )}
      <div className="form-row">
        <span>金额显示方式</span>
        <div style={{ display: 'flex', gap: 4 }}>
          {([['cny', '¥ 人民币'], ['site', '站内余额']] as const).map(([u, label]) => (
            <button key={u} type="button" className={`mini-pill ${curUnit === u ? 'on' : ''}`} onClick={() => void onUpdateConfig({ codexApiDisplayUnit: u })}>{label}</button>
          ))}
        </div>
      </div>
      {target && target.siteType === 'sub2api' && (
        <div style={{ fontSize: 10.5, lineHeight: 1.45, color: 'var(--text-2)', background: 'rgba(14,165,233,0.08)', border: '1px solid rgba(14,165,233,0.22)', borderRadius: 8, padding: '6px 8px', marginBottom: 4 }}>
          {target.pricingNote || '检测到 Sub2API 站点'}。可在下方填写实际倍率与站内换算比例；若为自有 Key，也可展开底部「远程查官方余额」同步真实余额与实测倍率。
        </div>
      )}
      {target && target.availableGroups.length > 0 && (
        <div className="form-row">
          <span>{list.length > 1 ? '该站分组倍率' : '中转站分组倍率'}</span>
          <select
            className="inp" style={{ width: 165, fontSize: 11 }}
            value={curGroup}
            onChange={e => { setRatioDraft(''); void patchProfile({ group: e.target.value, groupRatio: null }); }}
          >
            <option value="">默认 ({target.availableGroups.find(g => g.name === 'default')?.ratio ?? 1}x)</option>
            <option value="auto">按模型自动匹配分组 (推荐)</option>
            {target.availableGroups.map(g => <option key={g.name} value={g.name}>{g.name} ({g.ratio}x)</option>)}
          </select>
        </div>
      )}
      {target && (
        <>
          <div className="form-row">
            <span title="每个 API 渠道可独立设置倍率；留空则跟随上方分组">独立倍率 (留空跟分组)</span>
            <input
              className="inp tabular" style={{ width: 96 }} placeholder={String(target.effectiveGroupRatio)}
              value={ratioDraft} onChange={e => setRatioDraft(e.target.value)}
              onBlur={() => {
                const n = parseFloat(ratioDraft);
                void patchProfile({ groupRatio: Number.isFinite(n) && n > 0 ? n : null });
              }}
            />
          </div>
          <div className="form-row">
            <span title="若该站返回的是站内额度/美元而非人民币，可在此设置 1 站内额度折合多少元人民币；留空自动按站点配置换算">站内换算人民币比例</span>
            <input
              className="inp tabular" style={{ width: 96 }}
              placeholder={target.siteCnyRate > 0 ? `自动 (×${target.siteCnyRate})` : (target.siteType === 'sub2api' ? '需手填 (默认×7.2)' : '自动 (×7.2)')}
              value={rateDraft} onChange={e => setRateDraft(e.target.value)}
              onBlur={() => {
                const n = parseFloat(rateDraft);
                const v = Number.isFinite(n) && n > 0 ? n : 0;
                setRateDraft(v > 0 ? String(v) : '');
                void patchProfile({ cnyRate: v });
              }}
            />
          </div>
        </>
      )}
      <div className="form-row">
        <span>今日花费预警 (¥, 0关闭)</span>
        <input
          className="inp tabular" style={{ width: 96 }} value={budgetDraft}
          onChange={e => setBudgetDraft(e.target.value)}
          onBlur={() => {
            const v = Math.max(0, parseFloat(budgetDraft) || 0);
            setBudgetDraft(String(v));
            void onUpdateConfig({ codexApiDailyBudgetCny: v });
          }}
        />
      </div>
      {target && (
        <>
          <div className="form-row" style={{ borderTop: '1px solid var(--glass-border-soft)', marginTop: 3, paddingTop: 6 }}>
            <span style={{ cursor: 'pointer', color: 'var(--text-3)', fontSize: 11 }} onClick={() => setShowRemoteAdv(v => !v)}>
              {showRemoteAdv ? '▾ 隐藏：远程查官方余额（仅限自有 Key）' : '▸ 高级：远程查官方余额（默认关闭，不发 Key）'}
            </span>
          </div>
          {showRemoteAdv && (
            <>
              <div className="form-row">
                <span>为 {target.name} 开启远程余额</span>
                <button
                  type="button" role="switch" aria-checked={target.remoteBalanceEnabled}
                  className={`ios-switch sm ${target.remoteBalanceEnabled ? 'on' : ''}`}
                  onClick={() => void patchProfile({ remoteBalanceEnabled: !target.remoteBalanceEnabled })}
                ><span className="ios-switch-thumb" /></button>
              </div>
              {target.remoteBalanceEnabled && (
                <>
                  <div className="form-row">
                    <span>API Key（加密存本机）</span>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                      <input type="password" className="inp" style={{ width: 112, fontSize: 11 }} placeholder={target.hasApiKey ? '已就绪' : 'sk-...'} value={keyDraft} onChange={e => setKeyDraft(e.target.value)} />
                      <button className="mini-pill on" disabled={keyBusy} onClick={() => void saveKey()}>{keyBusy ? '验证…' : '保存'}</button>
                      {target.keySource === 'vault' && <button className="mini-pill" onClick={() => void onUnbindKey(target.key)}>清除</button>}
                    </div>
                  </div>
                  {keyErr && <div className="q-err">{keyErr}</div>}
                  <div className="form-row">
                    <span>低余额预警 (站内额)</span>
                    <input className="inp tabular" style={{ width: 82 }} value={lowDraft} onChange={e => setLowDraft(e.target.value)} onBlur={() => { const v = Math.max(0, parseFloat(lowDraft) || 0); setLowDraft(String(v)); void onUpdateConfig({ codexApiLowBalanceUsd: v }); }} />
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
      <div className="form-row" style={{ borderTop: '1px solid var(--glass-border-soft)', marginTop: 4, paddingTop: 6 }}>
        <span style={{ color: 'var(--text-3)' }}>不需要按量 API 计费？</span>
        <button type="button" className="mini-pill" onClick={() => void onUpdateConfig({ codexApiVisible: false })}>关闭并隐藏</button>
      </div>
        </>
      )}
    </div>
  );
}
