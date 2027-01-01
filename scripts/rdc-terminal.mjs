#!/usr/bin/env node
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { readInsomniaStatus } from './insomnia-status.mjs';
import { Dashboard } from './rdc-dashboard.mjs';

const home = os.homedir();
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..');

const tunnelExe = process.env.RDC_TUNNEL_EXE || path.join(
  home, 'Downloads', 'tunnel-client-v0.0.18-windows-amd64', 'tunnel-client.exe'
);
const profileFile = process.env.RDC_PROFILE_FILE || path.join(
  home, 'AppData', 'Roaming', 'tunnel-client', 'desktop-commander.yaml'
);
const logDir = process.env.RDC_LOG_DIR || path.join(home, '.rdc', 'logs');
const eventFile = path.join(logDir, 'events.jsonl');
const rawFile = path.join(logDir, 'tunnel.log');
const pidFile = path.join(home, '.rdc', 'rdc.pid');
const chromeDevToolsPortFile = path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'DevToolsActivePort');
const healthUrl = process.env.RDC_HEALTH_URL || 'http://127.0.0.1:8080/readyz';

const demo = process.argv.includes('--demo');
const check = process.argv.includes('--check');

fs.mkdirSync(logDir, { recursive: true });

const ansi = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  amber: '\x1b[38;2;255;193;7m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
  blue: '\x1b[34m',
  gray: '\x1b[90m',
  white: '\x1b[97m',
  hide: '\x1b[?25l',
  show: '\x1b[?25h',
  altOn: '\x1b[?1049h',
  altOff: '\x1b[?1049l',
};

const tty = Boolean(process.stdout.isTTY);
const cleanAnsi = text => String(text ?? '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
function validate() {
  const checks = [
    ['tunnel-client', tunnelExe, fs.existsSync(tunnelExe)],
    ['profile', profileFile, fs.existsSync(profileFile)],
    ['fork build', path.join(root, 'dist', 'index.js'), fs.existsSync(path.join(root, 'dist', 'index.js'))],
  ];
  for (const [name, p, ok] of checks) {
    console.log(`${ok ? '✓' : '✗'} ${name}: ${p}`);
  }
  process.exit(checks.every(([, , ok]) => ok) ? 0 : 1);
}

if (check) validate();

function killProcessTree(pid) {
  if (!pid || !Number.isFinite(Number(pid))) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    return;
  }
  try { process.kill(Number(pid), 'SIGTERM'); } catch {}
}

function stopPreviousInstance() {
  if (!fs.existsSync(pidFile)) return;
  try {
    const previousPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    if (Number.isFinite(previousPid) && previousPid > 0 && previousPid !== process.pid) {
      killProcessTree(previousPid);
    }
  } catch {}
  try { fs.unlinkSync(pidFile); } catch {}
}

function stopStaleTunnelInstances() {
  if (process.platform !== 'win32') return;
  const escapedProfile = profileFile.replace(/'/g, "''");
  const script = [
    `$profile = '${escapedProfile}'`,
    `Get-CimInstance Win32_Process | Where-Object {`,
    `  $_.Name -eq 'tunnel-client.exe' -and $_.CommandLine -like ('*' + $profile + '*')`,
    `} | ForEach-Object {`,
    `  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue`,
    `}`,
  ].join('; ');

  spawnSync('powershell.exe', ['-NoProfile', '-Command', script], {
    windowsHide: true,
    stdio: 'ignore',
  });
}


if (!demo) {
  stopPreviousInstance();
  stopStaleTunnelInstances();
  fs.writeFileSync(pidFile, String(process.pid), 'utf8');
}

let mcpHealth = null;
let chromeLive = 'checking';
let probing = false;
let checkedAt = '';
let child = null;
let eventOffset = fs.existsSync(eventFile) ? fs.statSync(eventFile).size : 0;
let partialEventLine = '';
let tunnelState = demo ? 'online' : 'connecting';
let mcpState = demo ? 'ready' : 'starting';
let chromeState = demo ? 'ready' : (fs.existsSync(chromeDevToolsPortFile) ? 'ready' : 'setup');
let insomniaState = demo ? 'ONLINE' : readInsomniaStatus(logDir).state;
let healthDetail = demo ? 'readyz HTTP 200 · local' : 'iniciando tunnel-client...';
let shuttingDown = false;
const sessionStartedAt = Date.now();


const machineName = os.hostname();
const nodeVersion = process.version;
const rdcVersion = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || 'dev';
  } catch { return 'dev'; }
})();
const gitBranch = (() => {
  try {
    return spawnSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8', windowsHide: true }).stdout.trim() || 'detached';
  } catch { return 'unknown'; }
})();
const gitCommit = (() => {
  try {
    return spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).stdout.trim() || '-------';
  } catch { return '-------'; }
})();
// Compara somente com a referência origin local (não promete atualização em tempo real).
const versionState = (() => {
  const upstream = `origin/${gitBranch}`;
  const run = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  if (run('rev-parse', '--verify', upstream).status !== 0) return 'SEM REFERÊNCIA';
  if (run('rev-parse', 'HEAD').stdout.trim() === run('rev-parse', upstream).stdout.trim()) return 'ATUAL';
  if (run('merge-base', '--is-ancestor', 'HEAD', upstream).status === 0) return 'ANTIGA';
  return 'DIFERENTE';
})();


const ui = new Dashboard();
if (process.argv.includes('--debug')) ui.view = 'debug';
let previous = [];
function drawChrome(force = false) {
  if (!tty || shuttingDown) return;
  const cols = process.stdout.columns || 100;
  const rows = process.stdout.rows || 25;
  const now = Date.now();
  const frame = ui.frame({
    version: rdcVersion, machine: machineName, git: gitBranch+'@'+gitCommit,
    start: sessionStartedAt, tunnel: tunnelState, health: healthDetail,
    mcp: demo ? { status:'ok', details:{ initialize:{ ok:true } } } : mcpHealth,
    processState: mcpState, chrome: demo ? 'online' : chromeLive, insomnia: insomniaState, checkedAt,
    stats: [
      'Túnel   '+healthDetail,
      'Processo MCP   '+mcpState+'     Chrome   '+(demo ? 'online' : chromeLive)+'     Insomnia   '+insomniaState,
      'Git   '+gitBranch+'@'+gitCommit+'   '+versionState+' (ref. local)',
      'Node   '+nodeVersion+'    PID '+process.pid+'    RDC '+Math.round(process.memoryUsage().rss/1048576)+' MB',
      'Memória do sistema   '+((os.totalmem()-os.freemem())/1073741824).toFixed(1)+' / '+(os.totalmem()/1073741824).toFixed(1)+' GB'
    ]
  },cols,rows,now);
  let output = '';
  frame.forEach((s,i)=>{
    if (force || previous[i]!==s) output+='\x1b['+(i+1)+';1H\x1b[2K '+s+ansi.reset;
  });
  if (output) process.stdout.write(output);
  previous = frame;
}
function setupScreen() {
  process.stdout.write(ansi.altOn+ansi.hide+'\x1b[2J');
  process.stdin.setRawMode?.(true);
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', key=>{
    if (key==='\x03' || key.toLowerCase()==='q') cleanup();
    ui.key(key);
    drawChrome();
  });
  process.stdout.on('resize',()=>drawChrome(true));
  setInterval(()=>drawChrome(),120).unref();
  drawChrome(true);
}
function receive(event) {
  ui.push(event);
  if (!tty) console.log(cleanAnsi([event.timestamp,event.status,event.tool,event.target,event.durationMs,event.result?.textPreview].filter(x=>x!=null).join(' ')));
}
function readNewEvents() {
  if (!fs.existsSync(eventFile)) return [];
  const stat = fs.statSync(eventFile);
  if (stat.size < eventOffset) {
    eventOffset = 0;
    partialEventLine = '';
  }
  if (stat.size === eventOffset) return [];

  const fd = fs.openSync(eventFile, 'r');
  const size = stat.size - eventOffset;
  const buf = Buffer.alloc(size);
  fs.readSync(fd, buf, 0, size, eventOffset);
  fs.closeSync(fd);
  eventOffset = stat.size;

  const combined = partialEventLine + buf.toString('utf8');
  const lines = combined.split(/\r?\n/);
  partialEventLine = lines.pop() || '';

  const parsed = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try { parsed.push(JSON.parse(line)); } catch {}
  }
  return parsed;
}

function pollEvents() {
  for (const event of readNewEvents()) receive(event);
}
async function localStatus(url) {
  try {
    const target = new URL(url);
    if (target.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(target.hostname)) return null;
    const res = await fetch(target, { signal: AbortSignal.timeout(900), redirect: 'error' });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

async function probeServices() {
  if (probing) return;
  probing = true;
  try {
    let browser = process.env.RDC_CHROME_BROWSER_URL;
    if (!browser && chromeState === 'ready') {
      try {
        const port = Number(fs.readFileSync(chromeDevToolsPortFile, 'utf8').split('\n')[0]);
        if (Number.isInteger(port) && port > 0 && port <= 65535) browser = 'http://127.0.0.1:' + port;
      } catch {}
    }
    const [mcp, chrome] = await Promise.all([
      localStatus(new URL('/health/mcp', healthUrl)),
      browser ? localStatus(browser.replace(/\/$/, '') + '/json/version') : null
    ]);
    mcpHealth = mcp;
    chromeLive = chrome?.webSocketDebuggerUrl ? 'online' : chromeState === 'setup' ? 'setup' : 'unknown';
    checkedAt = new Date().toLocaleTimeString('pt-BR');
  } finally { probing = false; }
}

function checkHealth() {
  if (demo || shuttingDown) return;

  chromeState = process.env.RDC_CHROME_BROWSER_URL || fs.existsSync(chromeDevToolsPortFile)
    ? 'ready'
    : 'setup';

  insomniaState = readInsomniaStatus(logDir).state;
  void probeServices();
  const req = http.get(healthUrl, { timeout: 800 }, res => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', chunk => body += chunk);
    res.on('end', () => {
      // A stale/manual tunnel may still own the health port. Never mark this
      // RDC instance online unless the child tunnel we spawned is still alive.
      if (!child || child.exitCode !== null) {
        tunnelState = 'offline';
        mcpState = 'stopped';
        healthDetail = 'health respondeu, mas o tunnel desta sessão não está ativo';
      } else if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
        tunnelState = 'online';
        healthDetail = `readyz HTTP ${res.statusCode} · ${healthUrl}`;
      } else {
        tunnelState = 'degraded';
        healthDetail = `readyz HTTP ${res.statusCode ?? '?'} · ${cleanAnsi(body).trim()}`;
      }
      drawChrome();
    });
  });

  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', () => {
    if (child && child.exitCode === null) {
      tunnelState = 'connecting';
      healthDetail = 'tunnel iniciado; aguardando readiness...';
    } else {
      tunnelState = 'offline';
      healthDetail = 'processo do tunnel não está ativo';
    }
    drawChrome();
  });
}

function cleanup(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  if (child?.pid) killProcessTree(child.pid);

  try {
    if (fs.existsSync(pidFile) && Number(fs.readFileSync(pidFile, 'utf8').trim()) === process.pid) {
      fs.unlinkSync(pidFile);
    }
  } catch {}

  if (tty) {
    process.stdout.write('\x1b[r' + ansi.show + ansi.altOff);
  }
  process.exit(code);
}


if (demo) {
  if (tty) setupScreen();
  for (const [i,tool] of ['read_file','start_process','list_directory'].entries()) {
    const event = {id:String(i),timestamp:new Date().toISOString(),tool,args: i===1 ? {command:'npm run build'} : {path:'src/server.ts'}};
    receive({...event,status:'started'});
    receive({...event,status:i===2?'error':'success',durationMs:45+i*512,result:{textPreview:['[Reading 40 lines from start]','Build concluído','O caminho aponta para um arquivo.'][i]}});
  }
  if (!tty) { console.log('Insomnia ● '+insomniaState+' (demo)'); process.exit(0); }
  drawChrome();
} else {
  if (!process.env.CONTROL_PLANE_API_KEY) {
    console.error('RDC sem autenticação. Use: rdc login');
    process.exit(2);
  }

  if (tty) setupScreen();

  const raw = fs.createWriteStream(rawFile, { flags: 'a' });

  child = spawn(tunnelExe, ['run', '--profile-file', profileFile, '--mcp.stdio-send-initialized-notification'], {
    env: process.env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  tunnelState = 'connecting';
  mcpState = 'starting';
  healthDetail = 'iniciando tunnel-client...';
  drawChrome(true);

  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    let pending = '';
    stream.on('data', chunk => {
      raw.write(chunk);
      const lines = (pending + chunk).split(/\r?\n/);
      pending = lines.pop().slice(-65536);
      for (const line of lines) {
        ui.log(line);
        if (!tty && ui.view === 'debug') console.log(cleanAnsi(line));
        if (/stdio MCP command started/i.test(line)) mcpState = 'ready';
        if (/stdio MCP command exited|stdio MCP command failed/i.test(line)) mcpState = 'stopped';
        if (/tunnel-client started/i.test(line)) {
          healthDetail = 'control plane conectado; validando readiness...';
        }
      }

    });
  }

  child.on('exit', code => {
    tunnelState = 'offline';
    mcpState = 'stopped';
    healthDetail = `tunnel-client finalizado (exit ${code ?? '?'})`;
    drawChrome(true);
    if (!tty) console.error('Túnel finalizado');
    if (!tty) setTimeout(() => cleanup(code ?? 1), 200);
  });

  checkHealth();
  const healthTimer = setInterval(() => {
    checkHealth();
  }, 1000);
  const eventTimer = setInterval(pollEvents, 120);

  process.on('SIGINT', () => cleanup(0));
  process.on('SIGTERM', () => cleanup(0));
  process.on('exit', () => {
    clearInterval(healthTimer);
    clearInterval(eventTimer);
    try { raw.end(); } catch {}
  });
}
