import type { ReleaseNote, UpdateInfo } from './types';

export const APP_VERSION = '2.4.9';
export const GITHUB_REPO = 'Nine924/ClashDock';
export const RELEASES_URL = `https://github.com/${GITHUB_REPO}/releases`;
export const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=8`;

export function normalizeVersion(v: string): string {
  return String(v || '').trim().replace(/^v/i, '').split('-')[0];
}

export function compareVersions(a: string, b: string): number {
  const pa = normalizeVersion(a).split('.').map(n => parseInt(n, 10) || 0);
  const pb = normalizeVersion(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

export const EMBEDDED_RELEASES: ReleaseNote[] = [
  {
    version: '2.4.9',
    date: '2026-12-31',
    headline: '新增 Sub2API 中转站架构适配、公开模型广场解析与 /v1/usage 余额同步',
    summary: '除了 New-API / One-API 外，现已支持自动识别 Sub2API 架构中转站，开放模型广场时自动解析分组倍率与单价，并可选接入 /v1/usage 同步真实余额与实测倍率。',
    url: `${RELEASES_URL}/tag/v2.4.9`,
    items: [
      { tag: 'feat', title: '自动识别 Sub2API 站点并解析公开模型广场', desc: '当站点不提供 /api/pricing 与 /api/status 时，自动探测 /api/v1/settings/public 识别 Sub2API 架构；未开启登录限制时自动拉取 /api/v1/model-plaza 解析各分组倍率与模型单价，避免误用默认参数。' },
      { tag: 'feat', title: '可选接入 Sub2API GET /v1/usage 余额与实测倍率', desc: '在高级选项手动开启远程余额查询时，自动适配 Sub2API 钱包余额、限额 Key 与订阅模式；未手填倍率时还会根据接口返回的 actual_cost / cost 自动推算真实计费倍率（默认仍零 Key 请求）。' },
      { tag: 'ui', title: '明确展示 Sub2API 定价与汇率手填引导', desc: '针对开启模型广场登录限制或不公开汇率的 Sub2API 站点，在卡片副标题与配置抽屉展示清晰提示与一键直达入口，并优化汇率占位文案避免默认 7.2 造成误算。' }
    ]
  },
  {
    version: '2.4.8',
    date: '2026-12-28',
    headline: '代理内核脱钩常驻，更新与重启彻底零断连',
    summary: '将独立模式下的 Mihomo 代理内核与悬浮窗界面彻底解耦，软件覆盖更新或重启界面期间代理不断线、AI 长连接零中断，并新增托盘双退出选项。',
    url: `${RELEASES_URL}/tag/v2.4.8`,
    items: [
      { tag: 'feat', title: '代理内核独立脱钩常驻（更新/重启 0 断连）', desc: '独立模式改用 detached 进程与独立日志文件启动 verge-mihomo，并持久化记录 PID；覆盖安装新版或重启界面时内核进程纹丝不动，本地代理端口与在途 SSE 长连接全程不中断。' },
      { tag: 'feat', title: '新版启动无感热接管内核', desc: '重启后自动认领运行中的独立内核并恢复 standalone 状态；若系统代理与当前节点已就绪，跳过多余的注册表刷新、GLOBAL 切换与节点重测，实现真正的零打扰接管。' },
      { tag: 'ui', title: '托盘右键拆分为双退出模式', desc: '新增「仅退出界面（保持梯子运行）」与「退出 ClashDock（关闭梯子）」两项；安装包升级或外部关闭界面默认保留梯子在线，手动点击关闭梯子时才校验 PID 安全停内核并关系统代理。' }
    ]
  },
  {
    version: '2.4.7',
    date: '2026-12-28',
    headline: '修复官方余额同步回弹、多端准实时校准与防断网安全保护',
    summary: '根治手动/自动同步官方余额后被旧节点配置覆盖回弹的问题，新增最低 1 分钟纯内存只读余额校准下拉菜单（绝不重载节点），并加入重载失败回滚与死代理自动放行直连双保险。',
    url: `${RELEASES_URL}/tag/v2.4.7`,
    items: [
      { tag: 'fix', title: '彻底修复同步官方余额后数秒内回弹为旧值', desc: '本地内核轮询仅在内核自身配置信息节点真正变化时才采纳余额，不再用旧配置文件里的历史余额覆盖刚同步的最新官方余额，并修复本地缓存缺时间戳时的回退问题。' },
      { tag: 'feat', title: '多端准实时官方余额同步（最低 1 分钟，不碰梯子）', desc: '解除后台 5 分钟硬缓存限制，支持 1 / 2 / 5 / 10 分钟纯内存只读拉取官方余额（适合电脑与手机共用同一订阅）；全程不写配置、不重载内核、不断开当前代理连接。' },
      { tag: 'ui', title: '余额卡片新增悬浮玻璃同步频率选项卡', desc: '点击余额卡片右上角频率徽标即可展开玻璃下拉菜单，直观选择同步周期并附带「立即同步官方余额」快捷项。' },
      { tag: 'fix', title: '新增节点重载失败自动回滚与死代理自动放行保护', desc: '更新节点写盘前自动备份原配置并在 reloadConfig 失败时即时回滚；若托管内核异常失联超 15 秒，自动关闭指向本地死端口的系统代理放行直连网络，杜绝国内外全断网锁死。' }
    ]
  },
  {
    version: '2.4.6',
    date: '2026-12-25',
    headline: '模型指纹验真、视角双向联动 & 顶栏与胶囊视觉精修',
    summary: '新增按量 API 两层模型指纹验真（零请求本地体检 + 手动多维度主动探针），修复远程余额自动切显，并打通客户端标签与统计视角双向联动、重构卡片顶栏母子层级与小胶囊渐变配色。',
    url: `${RELEASES_URL}/tag/v2.4.6`,
    items: [
      { tag: 'feat', title: '两层模型指纹验真（本地零请求体检 + 手动探针）', desc: '第一层纯本地扫描会话日志，自动标记响应模型漂移、长对话零缓存及思考链缺失；第二层支持手动触发极低消耗主动探针，覆盖协议头/ID 校验、差分中文分词器密度、Logprobs、严格工具调用与逻辑推理/TPS 实测。' },
      { tag: 'fix', title: '修复开启远程余额同步后需手动重选渠道才显示的问题', desc: '单渠道场景自动解包不再滞留在聚合态，多渠道聚合视角同步汇总已开启远程余额同步的渠道余额，并在缺失 Key 时给出明确提示。' },
      { tag: 'feat', title: '客户端标签与统计视角双向联动 + 动态最近模型', desc: '点击卡片顶栏 Codex / DSH 标签或中部客户端汇总卡片即可直接切换右侧统计视角（再点恢复本渠道），蓝色模型标签实时跟随当前视角最近一轮真实调用的模型。' },
      { tag: 'ui', title: '顶栏母子视觉层级重构与小胶囊 API 渐变配色同步', desc: '卡片顶栏重排为「无框粗体渠道名 + 等高轻胶囊」母级与缩进子级视角行；顶部小胶囊 API 徽标同步卡片主余额区的淡紫→浅天蓝液态玻璃渐变风格。' }
    ]
  },
  {
    version: '2.4.5',
    date: '2026-12-24',
    headline: '多 API 渠道独立监控、展开式选项卡 & 纯净人民币显示',
    summary: '支持同时监控多个按量 API、各站独立倍率与人民币换算、一键切换站内余额，并新增手动添加/移除 API 管理（未启用按量 API 可按需更新）。',
    url: `${RELEASES_URL}/tag/v2.4.5`,
    items: [
      { tag: 'feat', title: '多 API 自动检测与独立配置', desc: '自动识别 Codex、DeepSeek Harness、OpenCode 与 Claude Code 中的全部第三方按量 API，每个渠道可独立设置监测开关、计费倍率与站内换算人民币比例。' },
      { tag: 'feat', title: '手动添加 / 删除 / 恢复 API 渠道', desc: '支持在抽屉与下拉菜单中手动添加自定义 API（接口地址、倍率、换算比例与渠道 ID），移除自动检测渠道不改动本机配置且可随时一键恢复。' },
      { tag: 'ui', title: 'API 来源与会话视角均升级为展开选项卡', desc: '标题栏 API 来源与右侧视角（本渠道 / 仅 DSH / 仅 Codex / 全会话）统一改为悬浮玻璃下拉卡片，视觉更精简且支持单端独立查看。' },
      { tag: 'ui', title: '纯净人民币主显示 + 站内余额一键切换', desc: '移除冗余汇率混排文案，默认纯净显示折合人民币 ¥，顶部支持一键切至「站内余额」；全会话视角同时彻底剔除官方内置与订阅会话。' }
    ]
  },
  {
    version: '2.4.4',
    date: '2026-12-24',
    headline: '可选更新 · 接入 DeepSeek Harness 按量 API 账单',
    summary: '按需更新：主要面向在 DeepSeek Harness 中接入第三方按量 API 的用户；未在 DSH 使用按量 API 的用户可按需跳过，基础梯子监控与订阅额度与 v2.4.3 一致。',
    url: `${RELEASES_URL}/tag/v2.4.4`,
    items: [
      { tag: 'feat', title: '可选功能：仅按需更新', desc: '仅针对在 DeepSeek Harness (DSH) 中接入按量付费 API 的用户增强；未开启 API 账单或未安装 DSH 时完全零扫描、零开销。' },
      { tag: 'feat', title: '接入 DeepSeek Harness 会话计费', desc: '自动识别 ~/.dsh 自定义 API 渠道并增量解析 Zstd 会话日志，与同源 Codex 渠道自动合并计费，支持纯 DSH 独立使用。' },
      { tag: 'feat', title: '按模型自动匹配分组倍率', desc: '解析中转站公开定价的可用分组，多模型共享同一 Key 时可按模型自动套用各自倍率，并补充 Gemini / Claude / DeepSeek 参考单价。' },
      { tag: 'ui', title: 'API 账单新增双端来源拆分与筛选', desc: '卡片新增 Codex / DSH 来源徽章、分端统计条（点击可按端筛选模型明细）以及抽屉内 DSH 渠道独立选择项。' }
    ]
  },
  {
    version: '2.4.3',
    date: '2026-12-23',
    headline: '小胶囊徽章视觉统一与细节精修',
    summary: '统一灵动岛小胶囊内全部徽章高度、字号与玻璃高光，观感更规整利落。',
    url: `${RELEASES_URL}/tag/v2.4.3`,
    items: [
      { tag: 'ui', title: '小胶囊内徽章高度统一为 24px', desc: '地区、节点单价、延迟、API 账单、AI 额度环与右侧圆钮全部对齐同一 24px 水平线与 10.5px 字号，告别参差不齐。' },
      { tag: 'ui', title: '额度圆环与浅色模式细节打磨', desc: 'AI 额度环按比例同心收紧至 19×19px；优化浅色主题下延迟胶囊与 API 内嵌标签的底色对比度。' }
    ]
  },
  {
    version: '2.4.2',
    date: '2026-12-23',
    headline: 'API 按量计费改为可选模块 & 纯本地人民币推算',
    summary: '按量 API 计费默认关闭按需开启；开启后默认不发 Key，纯本地日志估算并主显示人民币 ¥。',
    url: `${RELEASES_URL}/tag/v2.4.2`,
    items: [
      { tag: 'feat', title: 'AI 按量 API 计费改为可选开关', desc: '新安装默认关闭，可在「设置 → AI 按量 API 计费监测（可选）」随时开关；关闭后彻底隐藏面板与胶囊且零后台扫描。' },
      { tag: 'feat', title: '默认纯本地零 Key 请求推算', desc: '关闭自动远端余额轮询，不携带 API Key 访问中转站，仅通过本机 Codex 会话日志与匿名公开价目表估算花费。' },
      { tag: 'ui', title: '原生人民币 ¥ 主显示', desc: '小胶囊、顶部标签、今日/本月账单、7 天柱图与分模型明细全面支持 ¥ 人民币 / $ 美元 / 双币种切换，自动匹配站点汇率并可自定义。' },
      { tag: 'feat', title: '本地今日花费预算提醒', desc: '新增纯本地今日 API 花费预算预警线；同时保留默认关闭的「远程官方余额同步」选项供自有 Key 用户按需开启。' }
    ]
  },
  {
    version: '2.4.1',
    date: '2026-12-23',
    headline: 'API 按量账单与订阅额度分开显示',
    url: `${RELEASES_URL}/tag/v2.4.1`,
    items: [
      { tag: 'ui', title: '独立的「API 账单」面板标签', desc: '详情面板顶部拆分为 梯子监控 / 订阅额度 / API 账单 三个标签，按量计费与订阅套餐互不混排。' },
      { tag: 'feat', title: '显示开关彻底解耦', desc: '隐藏 Codex 订阅额度不再连带隐藏 API 账单；API 账单面板与胶囊徽章各有独立开关。' }
    ]
  },
  {
    version: '2.4.0',
    date: '2026-12-23',
    headline: 'Codex 按量付费 API 监控 & 实时消费统计',
    summary: '自动识别 Codex 自定义付费 API，同步中转站余额与逐次 Token 账单。',
    url: `${RELEASES_URL}/tag/v2.4.0`,
    items: [
      { tag: 'feat', title: '自动识别 Codex 付费 API 渠道', desc: '自动解析 ~/.codex/config.toml 与公开定价表（支持 NewAPI/OneAPI 阶梯价与分组倍率），无需手填模型单价。' },
      { tag: 'feat', title: '本地会话 Token 与分模型账单', desc: '增量读取 Codex 会话日志，实时统计今日/本月花费、缓存命中率、推理占比、近 7 日趋势与各模型消耗。' },
      { tag: 'feat', title: 'API Key 本地加密同步官方余额', desc: '自动读取环境变量或本机加密绑定 API Key，同步官方余额、支持人民币汇率折算与低余额预警。' },
      { tag: 'ui', title: '小胶囊新增可开关 API 账单徽章', desc: '在桌面小胶囊一眼查看 API 余额或今日花费，支持在「小胶囊显示项」中独立开关。' }
    ]
  },
  {
    version: '2.3.5',
    date: '2026-12-22',
    headline: '小胶囊逐项自由定制 & 弹窗防重复触发',
    summary: '只留下你真正想看的数据，胶囊宽度自动紧贴内容伸缩。',
    url: `${RELEASES_URL}/tag/v2.3.5`,
    items: [
      { tag: 'feat', title: '小胶囊显示项独立开关', desc: '可在「设置 → 小胶囊显示项」自由开关代理灯、余额、今日花费、网速、地区、单价、延迟、同步键与 AI 额度环。' },
      { tag: 'perf', title: '胶囊宽度像素级自适应', desc: '关闭不需要的字段后，小胶囊与透明窗口会同步自动收窄，保持零多余留白与精准穿透。' },
      { tag: 'fix', title: '修复展开面板重复弹出更新公告', desc: '修正首开信号未消费的问题，确保每个新版本仅首次打开自动弹出一次。' }
    ]
  },
  {
    version: '2.3.4',
    date: '2026-12-22',
    headline: '更新公告中心 & 自动检测新版',
    summary: '随时了解每一次进化，朋友升级新版本不再迷路。',
    url: `${RELEASES_URL}/tag/v2.3.4`,
    items: [
      { tag: 'ui', title: '液态玻璃「更新公告」卡片', desc: '升级后首次打开优雅展示本次更新亮点，支持在顶栏与设置页随时回看历代版本。' },
      { tag: 'feat', title: 'GitHub 新版本静默检测', desc: '后台自动比对最新版本，发现更新时顶部出现轻盈徽标提醒，并可一键跳转下载。' },
      { tag: 'ui', title: '全主题视觉自适应', desc: '完整适配深空琉璃、冰晶浅色与明日香 EVA-02 主题，兼容液态玻璃与经典毛玻璃。' }
    ]
  },
  {
    version: '2.3.3',
    date: '2026-12-22',
    headline: '零遮挡穿透、贴顶自动收起 & 丝滑多屏',
    summary: '彻底解决顶部标签栏误遮挡与副屏拖不过去的问题。',
    url: `${RELEASES_URL}/tag/v2.3.3`,
    items: [
      { tag: 'fix', title: '像素级精准鼠标穿透', desc: '透明阴影边距完全不拦截点击，胶囊挂在浏览器上方也能随意点标签栏。' },
      { tag: 'feat', title: '贴顶自动收起（5px 光带）', desc: '移开鼠标自动收进屏幕顶边化作细长发光条，鼠标轻触顶边瞬时弹出。' },
      { tag: 'feat', title: '无缝跨副屏与一键切屏', desc: '重写跨屏拖拽坐标，支持多屏混合 DPI 自由拖动，设置与托盘可直接切换所在屏幕。' },
      { tag: 'perf', title: '更小巧的胶囊缩放下限', desc: '小胶囊最小缩放比例从 75% 降至 55%，小屏笔记本更省空间。' }
    ]
  },
  {
    version: '2.3.2',
    date: '2026-12-19',
    headline: '长连接抗断流加固 & 本地诊断日志',
    url: `${RELEASES_URL}/tag/v2.3.2`,
    items: [
      { tag: 'fix', title: 'Mihomo 长连接抗断流', desc: '自动加固 TCP Keep-Alive 与并发拨号并消除 IPv6 冲突，显著减少 AI 长对话中断。' },
      { tag: 'fix', title: 'AI 流式对话防打断保护', desc: '检测到正在进行 AI 请求时自动跳过后台测速与重载，避免在途连接被切断。' },
      { tag: 'perf', title: '稳定线路优先与诊断日志', desc: '对 CN2 / GIA / IEPL 等低抖动线路加权优选，并新增滚动诊断日志辅助排障。' }
    ]
  },
  {
    version: '2.3.1',
    date: '2026-12-19',
    headline: 'Apple 极简液态玻璃图标',
    url: `${RELEASES_URL}/tag/v2.3.1`,
    items: [
      { tag: 'ui', title: '全新液态玻璃应用图标', desc: '采用 iOS 26 银雾液态玻璃折射环与悬浮胶囊设计，风格统一更精致。' },
      { tag: 'fix', title: '自动构建发布流水线修复', desc: '修复 GitHub Actions 自动打包上传，每次发版稳定生成安装版与便携版。' }
    ]
  },
  {
    version: '2.3.0',
    date: '2026-12-19',
    headline: 'ClashDock 开源公开发布',
    url: `${RELEASES_URL}/tag/v2.3.0`,
    items: [
      { tag: 'feat', title: '桌面悬浮实时计费挂件', desc: '实时追踪按量节点费用、余额预警、延迟测速与节点 IP 纯净度检测。' },
      { tag: 'feat', title: '自适应 AI 编码额度监控', desc: '自动识别本机已安装的 Antigravity / Codex，在胶囊与面板同步查看剩余额度。' },
      { tag: 'feat', title: '独立内核托管 & 跨机便携', desc: '提供安装包与绿色便携版，无 Clash Verge 也可独立运行与管理代理。' }
    ]
  }
];

export function createDefaultUpdateInfo(): UpdateInfo {
  return {
    currentVersion: APP_VERSION,
    latestVersion: APP_VERSION,
    hasUpdate: false,
    checking: false,
    checkedAt: null,
    error: null,
    releasesUrl: RELEASES_URL,
    releases: EMBEDDED_RELEASES
  };
}
