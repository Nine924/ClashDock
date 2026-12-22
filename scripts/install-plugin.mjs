import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const projectRoot = path.resolve(process.cwd());
const pluginDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'vpn-billing-monitor');
fs.mkdirSync(path.join(pluginDir, 'assets'), { recursive: true });

fs.copyFileSync(
  path.join(projectRoot, 'assets', 'icon.png'),
  path.join(pluginDir, 'assets', 'logo.png')
);

const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
const pluginJson = {
  name: 'vpn-billing-monitor',
  version: pkg.version || '2.3.4',
  description: 'ClashDock · 实时监控代理流量、按量计费余额与 AI 编程额度（含右侧边栏实时面板、左侧栏仪表盘与对话查询）',
  logo: 'assets/logo.png'
};

const mcpConfig = {
  mcpServers: {
    monitor: {
      command: process.execPath,
      args: [path.join(projectRoot, 'dist', 'mcp-server', 'index.cjs')],
      env: {
        VPN_MONITOR_HTML: path.join(projectRoot, 'dist', 'mcp-ui', 'mcp.html')
      }
    }
  }
};

fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify(pluginJson, null, 2), 'utf8');
fs.writeFileSync(path.join(pluginDir, 'mcp_config.json'), JSON.stringify(mcpConfig, null, 2), 'utf8');
console.log('Installed Antigravity plugin at:', pluginDir);
