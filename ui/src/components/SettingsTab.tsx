import React, { useEffect, useState } from 'react';
import { APP_VERSION } from '@shared/changelog';
import { DEFAULT_CAPSULE_ITEMS, isQuotaCapsuleProviderVisible, isQuotaProviderVisible, resolveCapsuleItems } from '@shared/defaults';
import type { BillingMode, CapsuleItemsConfig, DisplayOption, MonitorConfig, MonitorSnapshot, UpdateInfo } from '@shared/types';

const CAPSULE_TOGGLE_ITEMS: Array<{ key: keyof CapsuleItemsConfig; label: string }> = [
  { key: 'proxyDot', label: '代理灯' },
  { key: 'balance', label: '余额' },
  { key: 'todayCost', label: '今日花费' },
  { key: 'speed', label: '实时网速' },
  { key: 'region', label: '节点地区' },
  { key: 'price', label: '节点单价' },
  { key: 'delay', label: '延迟' },
  { key: 'syncBtn', label: '同步键' },
  { key: 'codexApi', label: 'API 账单' }
];

interface Props {
  snap: MonitorSnapshot;
  config: MonitorConfig;
  isDesktop: boolean;
  updateInfo?: UpdateInfo;
  onOpenChangelog?: () => void;
  onCheckUpdates?: () => Promise<void>;
  onSave: (patch: Partial<MonitorConfig>) => Promise<void>;
  onCoreOption: (patch: { allowLan?: boolean; ipv6?: boolean }) => Promise<void>;
  onFlushDns: () => Promise<void>;
  onRestartCore: () => Promise<void>;
}

export function SettingsTab({ snap, config, isDesktop, updateInfo, onOpenChangelog, onCheckUpdates, onSave, onCoreOption, onFlushDns, onRestartCore }: Props) {
  const [mode, setMode] = useState<BillingMode>(config.billingMode);
  const [lowBal, setLowBal] = useState(String(config.lowBalanceCny));
  const [dailyBudget, setDailyBudget] = useState(String(config.dailyBudgetCny));
  const [highPrice, setHighPrice] = useState(String(config.highPriceThresholdCny));
  const [flatPrice, setFlatPrice] = useState(String(config.flatPricePerGb));
  const [pkgPrice, setPkgPrice] = useState(String(config.packagePriceCny));
  const [syncMin, setSyncMin] = useState(String(config.syncIntervalMin));
  const [rechargeUrl, setRechargeUrl] = useState(config.rechargeUrl || '');
  const [apiUrl, setApiUrl] = useState(config.customApiUrl || '');
  const [kernelPath, setKernelPath] = useState(config.customKernelPath || '');
  const [subUrl, setSubUrl] = useState('');
  const [saved, setSaved] = useState(false);
  const [displays, setDisplays] = useState<DisplayOption[]>([]);
  useEffect(() => {
    if (!isDesktop) return;
    void (window as any).vpnBridge?.listDisplays?.().then((d: DisplayOption[]) => {
      if (Array.isArray(d)) setDisplays(d);
    });
  }, [isDesktop]);

  const handleSave = async () => {
    const patch: Partial<MonitorConfig> = {
      billingMode: mode,
      lowBalanceCny: Math.max(0, parseFloat(lowBal) || 5),
      dailyBudgetCny: Math.max(0, parseFloat(dailyBudget) || 5),
      highPriceThresholdCny: Math.max(0.01, parseFloat(highPrice) || 0.3),
      flatPricePerGb: Math.max(0, parseFloat(flatPrice) || 0.25),
      packagePriceCny: Math.max(0, parseFloat(pkgPrice) || 0),
      syncIntervalMin: Math.max(1, parseInt(syncMin, 10) || 2),
      rechargeUrl: rechargeUrl.trim(),
      customApiUrl: apiUrl.trim(),
      customKernelPath: kernelPath.trim()
    };
    if (subUrl.trim()) patch.customSubUrl = subUrl.trim();
    await onSave(patch);
    setSubUrl('');
    setSaved(true);
    setTimeout(() => setSaved(false), 1600);
  };

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div className="form-row">
        <span>配色主题</span>
        <select className="inp" style={{ width: 145 }} value={config.theme === 'auto' ? 'dark' : config.theme} onChange={e => void onSave({ theme: e.target.value as 'dark' | 'light' | 'asuka' })}>
          <option value="dark">深空琉璃 (Dark)</option>
          <option value="light">冰晶浅色 (Light)</option>
          <option value="asuka">明日香 · EVA-02</option>
        </select>
      </div>
      <div className="form-row">
        <span title={snap.detectedHostThemePlugin ? `已检测到宿主美化插件：${snap.detectedHostThemePlugin}` : '未检测到宿主美化插件'}>
          插件主题礼让{snap.detectedHostThemePlugin ? ' (已检出黑曜)' : ''}
        </span>
        <select className="inp" style={{ width: 145 }} value={config.mcpThemeMode || 'smart_yield'} onChange={e => void onSave({ mcpThemeMode: e.target.value as any })}>
          <option value="smart_yield">智能礼让 (推荐)</option>
          <option value="follow_desktop">跟随桌面主题</option>
          <option value="host_only">始终融入宿主</option>
        </select>
      </div>
      <div className="form-row">
        <span>玻璃材质</span>
        <select className="inp" style={{ width: 145 }} value={config.glassStyle || 'liquid'} onChange={e => void onSave({ glassStyle: e.target.value as 'liquid' | 'frosted' })}>
          <option value="liquid">iOS 液态玻璃</option>
          <option value="frosted">iOS 经典毛玻璃</option>
        </select>
      </div>
      <div className="form-row">
        <span>不透明度 ({Math.round((config.glassOpacity ?? 0.74) * 100)}%)</span>
        <input
          type="range" className="glass-slider" min={35} max={100} step={1}
          value={Math.round((config.glassOpacity ?? 0.74) * 100)}
          onChange={e => {
            const v = Number(e.target.value) / 100;
            document.documentElement.style.setProperty('--glass-alpha', String(v));
            void onSave({ glassOpacity: v });
          }}
        />
      </div>
      {(config.glassStyle || 'liquid') === 'liquid' && (
        <div className="form-row">
          <span>光标高光强度 ({Math.round((config.glintStrength ?? 0.25) * 100)}%)</span>
          <input
            type="range" className="glass-slider" min={0} max={100} step={1}
            value={Math.round((config.glintStrength ?? 0.25) * 100)}
            onChange={e => {
              const v = Number(e.target.value) / 100;
              document.documentElement.style.setProperty('--glint-opacity', String(v));
              void onSave({ glintStrength: v });
            }}
          />
        </div>
      )}
      <div className="form-row">
        <span>计费模式</span>
        <select className="inp" style={{ width: 145 }} value={mode} onChange={e => setMode(e.target.value as BillingMode)}>
          <option value="per_node_cny">逐节点单价 (按量解析)</option>
          <option value="package_quota">套餐总价折算</option>
          <option value="flat_rate">统一固定单价</option>
        </select>
      </div>
      {mode === 'package_quota' && (
        <div className="form-row"><span>套餐总价 (¥)</span><input className="inp tabular" value={pkgPrice} onChange={e => setPkgPrice(e.target.value)} /></div>
      )}
      {mode === 'flat_rate' && (
        <div className="form-row"><span>固定单价 (¥/GB)</span><input className="inp tabular" value={flatPrice} onChange={e => setFlatPrice(e.target.value)} /></div>
      )}
      <div className="form-row"><span>低余额预警线 (¥)</span><input className="inp tabular" value={lowBal} onChange={e => setLowBal(e.target.value)} /></div>
      <div className="form-row"><span>今日预算提醒 (¥)</span><input className="inp tabular" value={dailyBudget} onChange={e => setDailyBudget(e.target.value)} /></div>
      <div className="form-row"><span>高价节点高亮 (≥¥/G)</span><input className="inp tabular" value={highPrice} onChange={e => setHighPrice(e.target.value)} /></div>
      <div className="form-row"><span title="仅纯拉取官方余额（不写配置、不重载节点、不断开代理），多设备共用推荐 1–2 分钟">官方余额同步周期 (分钟)</span><input className="inp tabular" value={syncMin} onChange={e => setSyncMin(e.target.value)} /></div>
      <div className="form-row">
        <span>充值页面地址</span>
        <input className="inp" style={{ width: 165 }} placeholder="https://your-provider.com" value={rechargeUrl} onChange={e => setRechargeUrl(e.target.value)} />
      </div>
      <div className="form-row">
        <span>备用订阅链接</span>
        <input className="inp" style={{ width: 165 }} placeholder={config.customSubUrl ? '已配置（留空不变）' : '自动读取 Clash Verge'} value={subUrl} onChange={e => setSubUrl(e.target.value)} />
      </div>
      <div className="form-row">
        <span>外部控制 API (选填)</span>
        <input className="inp" style={{ width: 165 }} placeholder="自动发现 Pipe / http://127.0.0.1:9097" value={apiUrl} onChange={e => setApiUrl(e.target.value)} />
      </div>
      <div className="form-row">
        <span>内核路径 (选填)</span>
        <input className="inp" style={{ width: 165 }} placeholder="自动搜索 verge-mihomo.exe" value={kernelPath} onChange={e => setKernelPath(e.target.value)} />
      </div>
      {isDesktop && (
        <>
          <div className="form-row">
            <span>灵动岛模式（顶栏居中吸附）</span>
            <button type="button" role="switch" aria-checked={Boolean(config.dynamicIsland)} className={`ios-switch sm ${config.dynamicIsland ? 'on' : ''}`} onClick={() => void onSave({ dynamicIsland: !config.dynamicIsland })}><span className="ios-switch-thumb" /></button>
          </div>
          <div className="form-row">
            <span>贴顶自动收起（悬停顶边弹出）</span>
            <button type="button" role="switch" aria-checked={Boolean(config.autoHideTop)} className={`ios-switch sm ${config.autoHideTop ? 'on' : ''}`} onClick={() => void onSave({ autoHideTop: !config.autoHideTop })}><span className="ios-switch-thumb" /></button>
          </div>
          {displays.length > 0 && (
            <div className="form-row">
              <span>所在屏幕</span>
              <select
                className="inp"
                style={{ width: 175 }}
                value={config.preferredDisplayId == null ? '' : String(config.preferredDisplayId)}
                onChange={e => {
                  const v = e.target.value ? Number(e.target.value) : null;
                  void (window as any).vpnBridge?.moveToDisplay?.(v);
                }}
              >
                <option value="">自动跟随当前屏</option>
                {displays.map(d => <option key={d.id} value={String(d.id)}>{d.label}</option>)}
              </select>
            </div>
          )}
          <div className="form-row">
            <span>小胶囊大小 ({Math.round((config.capsuleScale ?? 1) * 100)}%)</span>
            <input
              type="range" className="glass-slider" min={55} max={135} step={1}
              value={Math.round((config.capsuleScale ?? 1) * 100)}
              onChange={e => void onSave({ capsuleScale: Number(e.target.value) / 100 })}
            />
          </div>
          {(() => {
            const capItems = resolveCapsuleItems(config);
            const aiProvs = snap.aiQuota?.providers || [];
            const hasCodexApi = Boolean(config.codexApiVisible && snap.aiQuota?.codexApi?.configured);
            const visibleCapToggles = CAPSULE_TOGGLE_ITEMS.filter(x => x.key !== 'codexApi' || hasCodexApi);
            const anyOff = visibleCapToggles.some(x => !capItems[x.key]) || aiProvs.some(p => !isQuotaCapsuleProviderVisible(config, p.provider));
            return (
              <div className="cap-toggle-box">
                <div className="cap-toggle-head">
                  <span>小胶囊显示项</span>
                  {anyOff && (
                    <button
                      type="button"
                      className="mini-pill"
                      onClick={() => void onSave({
                        capsuleItems: { ...DEFAULT_CAPSULE_ITEMS },
                        showCapsuleQuotaBadge: true,
                        quotaCapsuleProviders: Object.fromEntries(aiProvs.map(p => [p.provider, true]))
                      })}
                    >全部显示</button>
                  )}
                </div>
                <div className="cap-toggle-grid">
                  {visibleCapToggles.map(item => {
                    const on = capItems[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        className={`mini-pill ${on ? 'on' : ''}`}
                        onClick={() => void onSave({ capsuleItems: { ...capItems, [item.key]: !on } })}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                  {aiProvs.map(p => {
                    const on = isQuotaCapsuleProviderVisible(config, p.provider);
                    return (
                      <button
                        key={p.provider}
                        type="button"
                        className={`mini-pill ${on ? 'on' : ''}`}
                        onClick={() => void onSave({
                          showCapsuleQuotaBadge: true,
                          ...(on ? {} : { quotaVisibleProviders: { ...(config.quotaVisibleProviders || {}), [p.provider]: true } }),
                          quotaCapsuleProviders: { ...(config.quotaCapsuleProviders || {}), [p.provider]: !on }
                        })}
                      >
                        {p.shortLabel} 额度
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </>
      )}
          {(snap.aiQuota?.providers?.length || 0) > 0 && (
            <div className="form-row">
              <span>显示的 AI 额度</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {snap.aiQuota.providers.map(p => {
                  const on = isQuotaProviderVisible(config, p.provider);
                  return (
                    <button
                      key={p.provider}
                      type="button"
                      className={`mini-pill ${on ? 'on' : ''}`}
                      onClick={() => void onSave({ quotaVisibleProviders: { ...(config.quotaVisibleProviders || {}), [p.provider]: !on } })}
                    >
                      {p.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="form-row">
            <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <span>AI 按量 API 计费监测（可选）</span>
              <span style={{ fontSize: 10, color: 'var(--text-3)' }}>
                {config.codexApiVisible
                  ? (snap.aiQuota?.codexApi?.configured
                    ? `已开启 · ${(snap.aiQuota.codexApi.providers?.length || 0) > 1 ? `已检出 ${snap.aiQuota.codexApi.providers.length} 个 API 渠道` : snap.aiQuota.codexApi.providerName}（纯本地估算）`
                    : '已开启 · 未检测到按量 API 配置')
                  : '已关闭 · 不显示 API 账单且零后台扫描'}
              </span>
            </span>
            <button type="button" role="switch" aria-checked={Boolean(config.codexApiVisible)} className={`ios-switch sm ${config.codexApiVisible ? 'on' : ''}`} onClick={() => void onSave({ codexApiVisible: !config.codexApiVisible })}><span className="ios-switch-thumb" /></button>
          </div>
      {isDesktop && (
        <>
          <div className="form-row">
            <span>缩小时始终置顶（小胶囊）</span>
            <button type="button" role="switch" aria-checked={config.capsuleAlwaysOnTop ?? true} className={`ios-switch sm ${(config.capsuleAlwaysOnTop ?? true) ? 'on' : ''}`} onClick={() => void onSave({ capsuleAlwaysOnTop: !(config.capsuleAlwaysOnTop ?? true) })}><span className="ios-switch-thumb" /></button>
          </div>
          <div className="form-row">
            <span>放大后始终置顶（详情面板）</span>
            <button type="button" role="switch" aria-checked={Boolean(config.panelAlwaysOnTop)} className={`ios-switch sm ${config.panelAlwaysOnTop ? 'on' : ''}`} onClick={() => void onSave({ panelAlwaysOnTop: !config.panelAlwaysOnTop })}><span className="ios-switch-thumb" /></button>
          </div>
          <div className="form-row">
            <span>开机优先自动启动</span>
            <button type="button" role="switch" aria-checked={config.autoStart} className={`ios-switch sm ${config.autoStart ? 'on' : ''}`} onClick={() => void onSave({ autoStart: !config.autoStart })}><span className="ios-switch-thumb" /></button>
          </div>
          <div className="form-row">
            <span>启动后自动打开梯子</span>
            <button type="button" role="switch" aria-checked={config.autoEnableProxyOnStart ?? true} className={`ios-switch sm ${(config.autoEnableProxyOnStart ?? true) ? 'on' : ''}`} onClick={() => void onSave({ autoEnableProxyOnStart: !(config.autoEnableProxyOnStart ?? true) })}><span className="ios-switch-thumb" /></button>
          </div>
          <div className="form-row">
            <span>启动按策略自动选节点</span>
            <button type="button" role="switch" aria-checked={config.autoSelectNodeOnStart ?? true} className={`ios-switch sm ${(config.autoSelectNodeOnStart ?? true) ? 'on' : ''}`} onClick={() => void onSave({ autoSelectNodeOnStart: !(config.autoSelectNodeOnStart ?? true) })}><span className="ios-switch-thumb" /></button>
          </div>
          <div className="form-row">
            <span>超时自动更新节点并重试</span>
            <button type="button" role="switch" aria-checked={config.autoRecoverOnTimeout ?? true} className={`ios-switch sm ${(config.autoRecoverOnTimeout ?? true) ? 'on' : ''}`} onClick={() => void onSave({ autoRecoverOnTimeout: !(config.autoRecoverOnTimeout ?? true) })}><span className="ios-switch-thumb" /></button>
          </div>
          <div className="form-row">
            <span>IP 纯净度优先（复用已用纯净 IP）</span>
            <button type="button" role="switch" aria-checked={config.preferHighPurityIp ?? true} className={`ios-switch sm ${(config.preferHighPurityIp ?? true) ? 'on' : ''}`} onClick={() => void onSave({ preferHighPurityIp: !(config.preferHighPurityIp ?? true) })}><span className="ios-switch-thumb" /></button>
          </div>
          <div className="form-row">
            <span>计划任务最优先自启</span>
            <button type="button" className="mini-pill" onClick={() => void (window as any).vpnBridge?.boostStartup?.()}>提升至最高优先级 (UAC)</button>
          </div>
          <div className="form-row">
            <span>低余额 / 超支系统通知</span>
            <button type="button" role="switch" aria-checked={config.notificationsEnabled} className={`ios-switch sm ${config.notificationsEnabled ? 'on' : ''}`} onClick={() => void onSave({ notificationsEnabled: !config.notificationsEnabled })}><span className="ios-switch-thumb" /></button>
          </div>
        </>
      )}
      <div className="form-row">
        <span>局域网共享 (Allow LAN)</span>
        <button type="button" role="switch" aria-checked={snap.allowLan} className={`ios-switch sm ${snap.allowLan ? 'on' : ''}`} onClick={() => void onCoreOption({ allowLan: !snap.allowLan })}><span className="ios-switch-thumb" /></button>
      </div>
      <div className="form-row">
        <span>未开 Clash 时独立托管内核</span>
        <button type="button" role="switch" aria-checked={config.autoStartCore ?? true} className={`ios-switch sm ${(config.autoStartCore ?? true) ? 'on' : ''}`} onClick={() => void onSave({ autoStartCore: !(config.autoStartCore ?? true) })}><span className="ios-switch-thumb" /></button>
      </div>
      <div className="form-row">
        <span>
          版本与更新 <span className="tabular" style={{ color: 'var(--text-3)' }}>v{APP_VERSION}</span>
          {updateInfo?.hasUpdate && <span style={{ marginLeft: 6, color: 'var(--cyan)', fontWeight: 700 }}>· 有新版 v{updateInfo.latestVersion}</span>}
        </span>
        <div style={{ display: 'flex', gap: 5 }}>
          {onOpenChangelog && (
            <button type="button" className={`mini-pill ${updateInfo?.hasUpdate ? 'on' : ''}`} onClick={onOpenChangelog}>更新公告</button>
          )}
          {onCheckUpdates && (
            <button type="button" className="mini-pill" disabled={updateInfo?.checking} onClick={() => void onCheckUpdates()}>
              {updateInfo?.checking ? '检测中…' : '检查更新'}
            </button>
          )}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, margin: '4px 0' }}>
        <button className="mini-pill" style={{ flex: 1, justifyContent: 'center', padding: '5px 8px' }} onClick={() => void onFlushDns()}>清空 DNS 缓存</button>
        <button className="mini-pill" style={{ flex: 1, justifyContent: 'center', padding: '5px 8px' }} onClick={() => void onRestartCore()}>重启代理内核</button>
      </div>
      <button className="btn-primary" style={{ marginTop: 6 }} onClick={() => void handleSave()}>
        {saved ? '✓ 已保存并生效' : '保存配置'}
      </button>
    </div>
  );
}
