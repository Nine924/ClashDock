<p align="center">
  <img src="./assets/icon.png" width="112" height="112" alt="ClashDock Logo" />
</p>

<h1 align="center">ClashDock（Clash 悬浮坞）</h1>

> Windows 液态玻璃 / 灵动岛桌面悬浮窗 —— 集 **Clash / Mihomo 代理控制**、**实时按量计费监控** 与 **多工具 AI 编程额度监测** 于一体的轻量桌面挂件。

## ✨ 核心特性

- **液态玻璃 & 灵动岛视效**：支持 iOS 液态玻璃 / 经典毛玻璃切换、透明度与光标高光无级调节、像素级精准穿透、贴顶自动收起（5px 发光条）、顶部灵动岛居中吸附、55%–135% 缩放与无缝跨副屏拖拽。
- **内置更新公告 & 新版提醒**：升级后首次打开自动弹出液态玻璃「What's New」更新亮点卡片，后台自动检测 GitHub Releases 新版本并在顶栏与设置页提醒一键下载。
- **多主题内置**：默认 `深空琉璃 (Dark)`、`冰晶浅色 (Light)`，另内置 `明日香 · EVA-02` 可选彩蛋主题。
- **Clash / Mihomo 深度控制**：一键开关系统代理、切换规则/全局/直连模式、节点测速、按地区优先级 + 价格/IP 纯净度智能选路、节点超时自动切线与订阅热更新、查看/断开实时连接、清空 DNS。
- **实时精准计费**：纯代理流量计量（自动剔除直连），支持 **按量逐节点单价**、**套餐总价折算**、**固定单价** 三种模式；内置低余额预警、今日预算提醒与近 30 日历史消费账本（纯 WASM 本地存储，无需额外运行库）。
- **自适应 AI 额度 & Codex API 按量计费监控（可选）**：自动探测本机已安装的 **Antigravity** / **OpenAI Codex**，支持订阅周期额度环，并可自动解析 Codex 自定义付费 API（NewAPI / OneAPI / OpenRouter / OpenAI），实时统计分模型 Token/缓存/费用、本机加密绑定 Key 同步官方余额与低余额预警。
- **开机极速自启**：支持“缩小时置顶、放大后不遮挡”，以及开机优先自动拉起内核与代理。

---

## 🚀 快速使用（Windows 10 / 11 x64）

前往右侧 **[Releases](../../releases)** 页面下载最新版本（二选一）：

| 安装包 | 说明 | 推荐人群 |
| :--- | :--- | :--- |
| **`ClashDock-Setup-*.exe`** | 标准安装向导，自动建桌面快捷方式、冷启动秒开、开机自启路径最稳定 | **大多数朋友首选** |
| **`ClashDock-Portable-*.zip`** | 免安装绿色压缩包，解压后直接运行 `ClashDock.exe` | 喜欢绿色免安装的用户 |

> **Windows SmartScreen 提示说明**：开源个人软件未购买商业代码签名证书，首次运行可能弹出蓝色“Windows 已保护你的电脑”提示，点击 **「更多信息」→「仍要运行」** 即可。

### 连接代理内核

1. **已安装 Clash Verge Rev（推荐，零配置）**：
   - 保持 Clash Verge 运行时，ClashDock 自动通过 Named Pipe 附着同步；
   - 退出 Clash Verge 后，ClashDock 也可自动扫描注册表/多盘符定位 `verge-mihomo.exe` 独立托管内核（未自动找到可在「设置 → 内核路径」手动填写）。
2. **使用其他 Clash / Mihomo 客户端（Clash Nyanpasu / FlClash / 纯 Mihomo 等）**：
   - 打开 ClashDock 详情面板 → **「设置」** → 填写 **「外部控制 API」**（如 `http://127.0.0.1:9097`）保存即可接入。

### 按需配置计费与充值入口

- 默认按量解析节点名里的单价（如 `| 0.25` 或倍率 `2x`）；如果是包月套餐，在 **「设置 → 计费模式」** 切换为 **套餐总价折算** 并填套餐价格即可。
- 如需一键跳转机场充值页，在 **「设置 → 充值页面地址」** 填入你的机场网址即可。

---

## 🧩 可选：Antigravity MCP 侧边栏插件

如果你同时使用 Google Antigravity，可在克隆仓库并执行 `npm run build` 后运行：

```bash
npm run install:plugin
```

即可在 Antigravity 右侧边栏与对话中直接呼出 ClashDock 实时面板与 AI 额度摘要（支持自动礼让宿主美化主题）。

---

## 🛠️ 从源码构建

需要 **Node.js 20+**（无需 C++ 编译器 / Python，依赖纯 WASM）：

```bash
npm ci
npx tsc --noEmit
npm run build        # 编译前端、MCP UI 与主进程
npm run start        # 开发模式启动桌面悬浮窗
npm run pack:release # 打包 NSIS 安装包 + Portable 绿色压缩包（输出至 release/）
```

---

## 🔒 隐私与开源协议

- **100% 本地运行**：所有流量账本（SQLite WASM）、配置文件与缓存均仅保存在本机 `%APPDATA%\vpn-billing-monitor\`，不向任何第三方服务器上传你的订阅链接、账号或浏览记录。
- 本项目基于 [MIT License](./LICENSE) 开源。
