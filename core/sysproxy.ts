import { execFile, execFileSync } from 'node:child_process';

const REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const DEFAULT_BYPASS = 'localhost;127.*;192.168.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.20.*;172.21.*;172.22.*;172.23.*;172.24.*;172.25.*;172.26.*;172.27.*;172.28.*;172.29.*;172.30.*;172.31.*;*.local;127.0.0.1;<local>';

export interface SystemProxyState {
  enabled: boolean;
  server: string;
  override: string;
}

function runPs(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
      { timeout: 5000, windowsHide: true },
      (err, stdout) => (err ? reject(err) : resolve(stdout.trim()))
    );
  });
}

export function readSystemProxyState(): Promise<SystemProxyState> {
  return new Promise(resolve => {
    execFile('reg.exe', ['query', REG_KEY], { timeout: 2000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve({ enabled: false, server: '', override: '' });
      const enM = stdout.match(/^\s*ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/im);
      const srvM = stdout.match(/^\s*ProxyServer\s+REG_SZ\s+(.*)$/im);
      const ovM = stdout.match(/^\s*ProxyOverride\s+REG_SZ\s+(.*)$/im);
      resolve({
        enabled: enM ? parseInt(enM[1], 16) === 1 : false,
        server: srvM ? srvM[1].trim() : '',
        override: ovM ? ovM[1].trim() : ''
      });
    });
  });
}

export async function readSystemProxyEnabled(): Promise<boolean> {
  return (await readSystemProxyState()).enabled;
}

export async function setSystemProxyEnabled(enabled: boolean, port = 7897): Promise<boolean> {
  const val = enabled ? 1 : 0;
  const serverLine = enabled
    ? `Set-ItemProperty -Path $p -Name ProxyServer -Value '127.0.0.1:${port}'; $ov = (Get-ItemProperty -Path $p -Name ProxyOverride -ErrorAction SilentlyContinue).ProxyOverride; if (-not $ov -or $ov -notmatch '127\\.') { Set-ItemProperty -Path $p -Name ProxyOverride -Value '${DEFAULT_BYPASS}' };`
    : '';
  const script = `
$p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
Set-ItemProperty -Path $p -Name ProxyEnable -Value ${val}
${serverLine}
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class InetOpt { [DllImport("wininet.dll", SetLastError=true)] public static extern bool InternetSetOption(IntPtr h, int opt, IntPtr buf, int len); }'
[InetOpt]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
[InetOpt]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
Write-Output '${val}'
`;
  try {
    const out = await runPs(script);
    return out.trim() === '1';
  } catch {
    execFileSync('reg.exe', ['add', REG_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', String(val), '/f'], { timeout: 2000, windowsHide: true });
    if (enabled) {
      execFileSync('reg.exe', ['add', REG_KEY, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', `127.0.0.1:${port}`, '/f'], { timeout: 2000, windowsHide: true });
    }
    return enabled;
  }
}

export function disableSystemProxySync(): void {
  try {
    execFileSync('reg.exe', ['add', REG_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '0', '/f'], {
      timeout: 2000,
      windowsHide: true
    });
  } catch { /* ignore */ }
}
