#!/usr/bin/env node
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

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
const chatDir = path.join(home, '.rdc', 'chat');
const chatMessagesFile = path.join(chatDir, 'messages.jsonl');
const chatAcksFile = path.join(chatDir, 'acks.jsonl');
const chatRepliesFile = path.join(chatDir, 'replies.jsonl');
const chatActiveSessionFile = path.join(chatDir, 'active-session.json');
const chatBridgeLeaseFile = path.join(chatDir, 'bridge-lease.json');
const pidFile = path.join(home, '.rdc', 'rdc.pid');
const chromeDevToolsPortFile = path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'DevToolsActivePort');
const windowsStatusFile = path.join(home, '.rdc', 'windows-mcp-status.json');
const voiceDir = path.join(home, '.rdc', 'voice');
const voiceStatusFile = path.join(voiceDir, 'status.json');
const voicePython = process.env.RDC_VOICE_PYTHON || path.join(voiceDir, '.venv', 'Scripts', 'python.exe');
const voiceScript = path.join(root, 'scripts', 'rdc-voice-listener.py');
const freefallInteractiveDir = path.join(home, '.rdc', 'freefall-interactive');
const freefallInteractiveStatusFile = path.join(freefallInteractiveDir, 'status.json');
const freefallInteractiveScript = path.join(root, 'scripts', 'rdc-freefall-interactive.mjs');
const freefallManagedRuntime = path.join(home, '.rdc', 'freefall', '.venv', 'Scripts', 'freefall.exe');
const freefallRuntime = process.env.RDC_FREEFALL_COMMAND || freefallManagedRuntime;
const freefallInteractiveEnabled = process.platform === 'win32' && process.env.RDC_FREEFALL_INTERACTIVE !== '0';

function windowsStatus() {
  if (process.env.RDC_WINDOWS_MCP_ENABLED !== '1') return 'OFF';
  try {
    const value = JSON.parse(fs.readFileSync(windowsStatusFile, 'utf8'));
    if (Date.now() - new Date(value.updatedAt).getTime() > 60000) return 'STALE';
    return String(value.state || 'UNKNOWN').toUpperCase() + (value.toolsCount ? ' (' + value.toolsCount + ')' : '');
  } catch { return 'WAITING'; }
}

function freefallInteractiveStatus() {
  if (!freefallInteractiveEnabled) return 'OFF';
  try {
    const value = JSON.parse(fs.readFileSync(freefallInteractiveStatusFile, 'utf8'));
    const updatedAt = new Date(value.updatedAt).getTime();
    if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > 5000) {
      return freefallBridgeChild ? 'STARTING' : 'STALE';
    }
    const state = String(value.state || 'UNKNOWN').toUpperCase();
    return state === 'ONLINE' ? `ONLINE (${value.toolsCount ?? 0}) Q:${value.queueDepth ?? 0}${value.stopping ? ' STOP' : value.processing ? ' RUN' : ''}` : state;
  } catch {
    return freefallBridgeChild ? 'STARTING' : 'WAITING';
  }
}
const healthUrl = process.env.RDC_HEALTH_URL || 'http://127.0.0.1:8080/readyz';

let debug = process.argv.includes('--debug');
const demo = process.argv.includes('--demo');
const check = process.argv.includes('--check');
const voiceRequested = process.argv.includes('--voice') || process.env.RDC_VOICE === '1';

fs.mkdirSync(logDir, { recursive: true });
fs.mkdirSync(chatDir, { recursive: true });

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
const color = (code, text) => tty ? code + text + ansi.reset : text;
const cleanAnsi = text => String(text ?? '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
const time = iso => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '--:--:--' : d.toLocaleTimeString('pt-BR', { hour12: false });
};
const duration = ms => typeof ms === 'number'
  ? (ms >= 1000 ? (ms / 1000).toFixed(ms >= 10000 ? 1 : 2) + 's' : ms + 'ms')
  : '';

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

const chatSessionId = 'session_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);

if (!demo) {
  stopPreviousInstance();
  stopStaleTunnelInstances();
  fs.writeFileSync(pidFile, String(process.pid), 'utf8');
  fs.writeFileSync(chatActiveSessionFile, JSON.stringify({
    sessionId: chatSessionId,
    startedAt: new Date().toISOString(),
  }) + '\n', 'utf8');
}

let child = null;
let eventOffset = fs.existsSync(eventFile) ? fs.statSync(eventFile).size : 0;
let partialEventLine = '';
let historyLines = [];
let viewportTop = 0;
let followTail = true;
let tunnelState = demo ? 'online' : 'connecting';
let mcpState = demo ? 'ready' : 'starting';
let chromeState = demo ? 'ready' : (fs.existsSync(chromeDevToolsPortFile) ? 'ready' : 'setup');
let healthDetail = demo ? 'readyz HTTP 200 · local' : 'iniciando tunnel-client...';
let lastTunnelLine = '';
let shuttingDown = false;
let headerKey = '';
let chromeReady = false;
let chatInputMode = false;
let chatInput = '';
let ackOffset = fs.existsSync(chatAcksFile) ? fs.statSync(chatAcksFile).size : 0;
let partialAckLine = '';
let replyOffset = fs.existsSync(chatRepliesFile) ? fs.statSync(chatRepliesFile).size : 0;
let partialReplyLine = '';
let assistantReplyQueue = [];
let assistantTyping = false;
let freefallBridgeChild = null;
let freefallRetryTimer = null;
let freefallRetryAttempt = 0;
let freefallStartedAt = 0;
let voiceChild = null;
let voiceState = 'off';
let voiceStopping = false;
let voiceStdoutBuffer = '';
let voiceWakeWord = process.env.RDC_VOICE_WAKE_WORD || 'rdc';
let voiceModel = process.env.RDC_VOICE_MODEL || 'small';
let voiceDevice = process.env.RDC_VOICE_DEVICE || '';
let voiceDetail = '';
const chatMessageStates = new Map();
const CHAT_PENDING_TIMEOUT_MS = 20000;
const CHAT_RESPONSE_TIMEOUT_MS = 35000;
const CHAT_BRIDGE_LEASE_TTL_MS = 18000;

const sessionStartedAt = Date.now();

const RDC_ART = [
  '██████╗  ██████╗  ██████╗',
  '██╔══██╗ ██╔══██╗██╔════╝',
  '██████╔╝ ██║  ██║██║     ',
  '██╔══██╗ ██║  ██║██║     ',
  '██║  ██║ ██████╔╝╚██████╗',
  '╚═╝  ╚═╝ ╚═════╝  ╚═════╝',
];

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

let sessionStats = {
  started: 0,
  success: 0,
  error: 0,
  currentTool: 'idle',
  currentSince: 0,
  lastTool: 'nenhuma',
  lastDuration: undefined,
};

const HEADER_ROWS = 13;
const BODY_TOP = HEADER_ROWS + 1;

function terminalRows() {
  return Math.max(process.stdout.rows || 30, 12);
}

function terminalCols() {
  return Math.max(process.stdout.columns || 100, 72);
}

function bodyBottom() {
  return Math.max(BODY_TOP, terminalRows() - 2);
}

function footerRow() {
  return terminalRows();
}

function move(row, col = 1) {
  if (tty) process.stdout.write(`\x1b[${row};${col}H`);
}

function clearLine() {
  if (tty) process.stdout.write('\x1b[2K');
}

function stateBadge(state, kind = 'tunnel') {
  if (state === 'online' || state === 'ready') return color(ansi.green, '● ONLINE');
  if (state === 'connecting' || state === 'starting') return color(ansi.yellow, '● CONECTANDO');
  if (state === 'degraded') return color(ansi.yellow, '● DEGRADADO');
  return color(ansi.red, kind === 'mcp' ? '● PARADO' : '● OFFLINE');
}

function voiceBadge() {
  if (voiceState === 'ptt_ready') return color(ansi.cyan, '● PTT');
  if (voiceState === 'recording') return color(ansi.red, '● REC');
  if (voiceState === 'transcribing') return color(ansi.yellow, '● STT');
  if (voiceState === 'listening') return color(ansi.green, '● LISTEN');
  if (voiceState === 'starting' || voiceState === 'loading') return color(ansi.yellow, '● START');
  if (voiceState === 'setup') return color(ansi.yellow, '● SETUP');
  if (voiceState === 'error') return color(ansi.red, '● ERROR');
  return color(ansi.gray, '● OFF');
}

function setupScreen() {
  if (!tty) return;
  process.stdout.write(ansi.altOn + ansi.hide + '\x1b[2J\x1b[H');
  process.stdout.write(`\x1b[${BODY_TOP};${bodyBottom()}r`);
  chromeReady = true;
  drawChrome(true);
  move(bodyBottom(), 1);
}

function formatUptime(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function fit(text, width) {
  const value = cleanAnsi(text);
  if (value.length <= width) return value;
  return value.slice(0, Math.max(0, width - 1)) + '…';
}

function drawChrome(force = false) {
  if (!tty) return;

  const uptime = formatUptime(Date.now() - sessionStartedAt);
  const activeFor = sessionStats.currentSince
    ? duration(Date.now() - sessionStats.currentSince)
    : '';
  const key = JSON.stringify([
    tunnelState, mcpState, chromeState, windowsStatus(), freefallInteractiveStatus(), healthDetail, debug,
    voiceState, voiceWakeWord, voiceDevice, terminalCols(), terminalRows(), uptime, sessionStats
  ]);
  if (!force && key === headerKey) return;
  headerKey = key;

  const cols = terminalCols();
  const inner = Math.max(20, cols - 2);
  const topLabel = ` RDC v${rdcVersion} · AGENT RUNTIME `;
  const top = '╭' + topLabel + '─'.repeat(Math.max(0, inner - topLabel.length)) + '╮';
  const bottom = '╰' + '─'.repeat(inner) + '╯';

  const chromeBadge = chromeState === 'ready'
    ? color(ansi.green, '● READY')
    : color(ansi.yellow, '● SETUP');
  const modeBadge = color(debug ? ansi.yellow : ansi.cyan, debug ? 'DEBUG' : 'AGENT');
  const ramUsedGb = ((os.totalmem() - os.freemem()) / 1024 / 1024 / 1024).toFixed(1);
  const ramTotalGb = (os.totalmem() / 1024 / 1024 / 1024).toFixed(1);
  const rdcMemMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
  const currentTool = sessionStats.currentTool === 'idle'
    ? color(ansi.gray, 'idle')
    : color(ansi.cyan, sessionStats.currentTool) + (activeFor ? color(ansi.dim, ' · ' + activeFor) : '');

  const currentBottom = bodyBottom();
  process.stdout.write('\x1b7');

  move(1); clearLine(); process.stdout.write(color(ansi.bold, top));

  for (let i = 0; i < RDC_ART.length; i++) {
    move(2 + i); clearLine();
    process.stdout.write('│  ' + color(ansi.white, RDC_ART[i]));
  }

  move(8); clearLine();
  process.stdout.write(
    '│ ' + color(ansi.dim, 'CORE') + '  ' +
    color(ansi.dim, 'Tunnel') + ' ' + stateBadge(tunnelState) + '   ' +
    color(ansi.dim, 'MCP') + ' ' + stateBadge(mcpState, 'mcp') + '   ' +
    color(ansi.dim, 'Chat') + ' ' + (isChatBridgeActive()
      ? color(ansi.green, '● LISTENING')
      : color(ansi.gray, '● IDLE')) + '   ' +
    color(ansi.dim, 'Voice') + ' ' + voiceBadge() + '   ' +
    color(ansi.dim, 'Chrome') + ' ' + chromeBadge + '   ' +
    color(ansi.dim, 'Windows MCP') + ' ' + color(ansi.cyan, windowsStatus()) + '   ' +
    color(ansi.dim, 'FF') + ' ' + color(
      freefallInteractiveStatus().startsWith('ONLINE') ? ansi.green : ansi.yellow,
      freefallInteractiveStatus()
    ) + '   ' +
    color(ansi.dim, 'Guard') + ' ' + color(ansi.green, '● SAFE') + '   ' +
    color(ansi.dim, 'Mode') + ' ' + modeBadge
  );

  move(9); clearLine();
  process.stdout.write(
    '│ ' + color(ansi.dim, 'NODE') + '  ' +
    fit(machineName, 18) + '   ' +
    color(ansi.dim, 'git') + ' ' + fit(gitBranch, 20) + '@' + gitCommit + ' ' +
    color(versionState === 'ANTIGA' ? ansi.yellow : versionState === 'ATUAL' ? ansi.green : ansi.gray, '[' + versionState + ']') + '   ' +
    color(ansi.dim, 'pid') + ' ' + process.pid + '   ' +
    color(ansi.dim, 'ram') + ' ' + ramUsedGb + '/' + ramTotalGb + 'G' + '   ' +
    color(ansi.dim, 'rdc') + ' ' + rdcMemMb + 'M' + '   ' +
    color(ansi.dim, 'up') + ' ' + uptime
  );

  move(10); clearLine();
  process.stdout.write(
    '│ ' + color(ansi.dim, 'TASK') + '  ' + currentTool + '   ' +
    color(ansi.dim, 'calls') + ' ' + sessionStats.started + '   ' +
    color(ansi.green, '✓ ' + sessionStats.success) + '   ' +
    color(ansi.red, '✗ ' + sessionStats.error) + '   ' +
    color(ansi.dim, 'last') + ' ' + fit(sessionStats.lastTool, 24) +
    (sessionStats.lastDuration !== undefined ? ' · ' + duration(sessionStats.lastDuration) : '')
  );

  move(11); clearLine();
  process.stdout.write('│ ' + color(ansi.dim, 'LINK') + '  ' + fit(healthDetail, Math.max(20, inner - 9)));

  move(12); clearLine(); process.stdout.write(color(ansi.bold, bottom));

  move(13); clearLine();
  process.stdout.write(
    color(ansi.gray, '   ACTIVITY') + '  ' +
    color(ansi.dim, 'comandos · arquivos · browser · ssh · resultados em tempo real')
  );

  move(footerRow()); clearLine();
  if (chatInputMode) {
    process.stdout.write(
      '  ' + color(ansi.cyan, 'CHAT') + '  > ' + chatInput +
      color(ansi.dim, '   Enter enviar   Esc cancelar')
    );
  } else {
    const historyState = followTail
      ? color(ansi.green, 'LIVE')
      : color(ansi.yellow, `HISTÓRICO · ${viewportTop + 1}/${Math.max(historyLines.length, 1)}`);
    process.stdout.write(
      '  ' + historyState +
      color(ansi.dim, '   I chat   V voz   T falar   ↑↓/JK navegar   PgUp/PgDn página   Home topo   G/End live   D debug   Q sair')
    );
  }

  process.stdout.write(`\x1b[${BODY_TOP};${currentBottom}r`);
  process.stdout.write('\x1b8');
}

function bodyHeight() {
  return Math.max(1, bodyBottom() - BODY_TOP + 1);
}

function maxViewportTop() {
  return Math.max(0, historyLines.length - bodyHeight());
}

function renderViewport() {
  if (!tty) return;

  if (followTail) viewportTop = maxViewportTop();
  viewportTop = Math.max(0, Math.min(viewportTop, maxViewportTop()));

  process.stdout.write('\x1b7');
  for (let row = BODY_TOP; row <= bodyBottom(); row++) {
    move(row); clearLine();
    const index = viewportTop + (row - BODY_TOP);
    if (index < historyLines.length) {
      process.stdout.write(historyLines[index]);
    }
  }
  process.stdout.write('\x1b8');
  drawChrome(true);
}

function pushHistoryLine(line = '') {
  const raw = String(line);
  const plain = cleanAnsi(raw);
  const maxWidth = Math.max(20, terminalCols() - 1);

  if (plain.length <= maxWidth) {
    historyLines.push(raw);
  } else {
    for (let i = 0; i < plain.length; i += maxWidth) {
      historyLines.push(plain.slice(i, i + maxWidth));
    }
  }

  if (historyLines.length > 20000) {
    const removed = historyLines.length - 20000;
    historyLines = historyLines.slice(removed);
    viewportTop = Math.max(0, viewportTop - removed);
  }
}

function navigateHistory(delta) {
  followTail = false;
  viewportTop = Math.max(0, Math.min(viewportTop + delta, maxViewportTop()));
  if (viewportTop >= maxViewportTop()) followTail = true;
  renderViewport();
}

function goLive() {
  followTail = true;
  viewportTop = maxViewportTop();
  renderViewport();
}

function handleNavigationKey(key) {
  if (key === '\u001b[A' || key === 'k' || key === 'K') {
    navigateHistory(-1);
    return true;
  }
  if (key === '\u001b[B' || key === 'j' || key === 'J') {
    navigateHistory(1);
    return true;
  }
  if (key === '\u001b[5~') {
    navigateHistory(-Math.max(1, bodyHeight() - 2));
    return true;
  }
  if (key === '\u001b[6~') {
    navigateHistory(Math.max(1, bodyHeight() - 2));
    return true;
  }
  if (key === '\u001b[H' || key === '\u001b[1~') {
    followTail = false;
    viewportTop = 0;
    renderViewport();
    return true;
  }
  if (key === '\u001b[F' || key === '\u001b[4~' || key === 'g' || key === 'G') {
    goLive();
    return true;
  }
  return false;
}

function writeBody(text = '') {
  const normalized = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!tty) {
    process.stdout.write(normalized.endsWith('\n') ? normalized : normalized + '\n');
    return;
  }

  for (const line of normalized.split('\n')) {
    pushHistoryLine(line);
  }

  renderViewport();
}


function chatStatusText(status) {
  if (status === 'pending') return color(ansi.gray, '● pendente');
  if (status === 'waiting') return color(ansi.amber, '● entregue ao ChatGPT · aguardando resposta');
  if (status === 'received') return color(ansi.green, '● resposta recebida');
  if (status === 'error') return color(ansi.red, '● falha ou resposta não recebida');
  return color(ansi.gray, '●');
}

function setChatMessageStatus(messageId, status) {
  const state = chatMessageStates.get(messageId);
  if (!state) return;

  state.status = status;
  if (status === 'waiting') state.acknowledgedAt = Date.now();
  if (status === 'received') state.receivedAt = Date.now();

  if (Number.isInteger(state.statusLineIndex) && state.statusLineIndex >= 0 && state.statusLineIndex < historyLines.length) {
    historyLines[state.statusLineIndex] = '    ' + chatStatusText(status);
    renderViewport();
  }
}

function isChatBridgeActive() {
  try {
    if (!fs.existsSync(chatBridgeLeaseFile)) return false;
    const lease = JSON.parse(fs.readFileSync(chatBridgeLeaseFile, 'utf8'));
    const activeAt = Date.parse(lease?.activeAt || '');
    return Number.isFinite(activeAt) && Date.now() - activeAt <= CHAT_BRIDGE_LEASE_TTL_MS;
  } catch {
    return false;
  }
}

function enqueueTerminalMessage(text, source = 'chat') {
  if (!isChatBridgeActive()) {
    writeBody('');
    writeBody(' ' + color(source === 'voice' ? ansi.green : ansi.cyan, source === 'voice' ? 'VOICE' : 'YOU'));
    for (const line of wrapAssistantText(text)) {
      writeBody(line ? '    ' + line : '');
    }
    writeBody('    ' + color(ansi.red, '● bridge do ChatGPT inativo'));
    writeBody('');
    return null;
  }

  const message = {
    id: (source === 'voice' ? 'voice_' : 'msg_') + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8),
    sessionId: chatSessionId,
    createdAt: new Date().toISOString(),
    text: String(text).trim(),
  };
  if (!message.text) return null;
  fs.appendFileSync(chatMessagesFile, JSON.stringify(message) + '\n', 'utf8');
  writeBody('');
  writeBody(' ' + color(source === 'voice' ? ansi.green : ansi.cyan, source === 'voice' ? 'VOICE' : 'YOU'));
  for (const line of wrapAssistantText(message.text)) {
    writeBody(line ? '    ' + line : '');
  }

  const statusLineIndex = historyLines.length;
  pushHistoryLine('    ' + chatStatusText('pending'));
  renderViewport();
  writeBody('');

  chatMessageStates.set(message.id, {
    id: message.id,
    status: 'pending',
    createdAt: Date.now(),
    acknowledgedAt: 0,
    receivedAt: 0,
    statusLineIndex,
  });

  return message;
}

function printVoiceStatus() {
  const device = voiceDevice ? ` device=${voiceDevice}` : '';
  const detail = voiceDetail ? ` · ${voiceDetail}` : '';
  writeBody(color(
    voiceState === 'error' ? ansi.red : voiceState === 'listening' ? ansi.green : ansi.gray,
    ` voice ${voiceState} · wake="${voiceWakeWord || 'off'}" · model=${voiceModel}${device}${detail}`
  ));
}

function handleVoiceEvent(event) {
  if (!event || typeof event !== 'object') return;

  if (event.type === 'loading_model') {
    voiceState = 'loading';
    voiceDetail = `carregando ${event.model || voiceModel}`;
    drawChrome(true);
    return;
  }

  if (event.ptt && ['ptt_ready', 'recording', 'transcribing'].includes(event.type)) {
    voiceState = event.type;
    voiceDetail = `${event.key}: ${event.type === 'recording' ? 'capturando' : event.type === 'transcribing' ? 'transcrevendo' : 'microfone fechado'}`;
    drawChrome(true);
    return;
  }
  if (event.type === 'ready') {
    voiceState = 'listening';
    voiceDetail = `${event.deviceName || 'microfone'} @ ${event.sampleRate || '?'}Hz`;
    drawChrome(true);
    writeBody(color(ansi.green, event.ptt ? ` voice PTT pronta · segure ${event.wakeWord} para falar` : event.once ? ' voice pronta · fale agora' : ` voice pronta · diga "${voiceWakeWord} ..." `));
    return;
  }

  if (event.type === 'command' && typeof event.text === 'string' && event.text.trim()) {
    voiceState = 'listening';
    voiceDetail = 'comando reconhecido';
    drawChrome(true);
    enqueueTerminalMessage(event.text.trim(), 'voice');
    return;
  }

  if (event.type === 'error') {
    voiceState = 'listening';
    voiceDetail = String(event.message || 'erro de transcrição');
    drawChrome(true);
    writeBody(color(ansi.yellow, ' voice: ' + voiceDetail));
    return;
  }

  if (event.type === 'fatal') {
    voiceState = 'error';
    voiceDetail = String(event.message || 'falha no listener');
    drawChrome(true);
    writeBody(color(ansi.red, ' voice: ' + voiceDetail));
    return;
  }

  if (debug && event.type === 'ignored') {
    writeBody(color(ansi.gray, ' voice ignorou áudio sem wake word'));
  }
}

function checkFreefallWatchdog() {
  const active = freefallBridgeChild;
  if (shuttingDown || !active?.pid || active.exitCode !== null) return;
  if (Date.now() - freefallStartedAt < 45_000) return;
  let healthy = false;
  try {
    const status = JSON.parse(fs.readFileSync(freefallInteractiveStatusFile, 'utf8'));
    const age = Date.now() - Date.parse(status.updatedAt);
    healthy = status.bridgePid === active.pid && Number.isFinite(age) && age >= 0 && age < 10_000;
  } catch {}
  if (healthy) return;
  writeBody(color(ansi.yellow, ' freefall: heartbeat ausente; encerrando bridge para reconectar sem repetir comandos'));
  killProcessTree(active.pid);
  // The exit handler schedules reconnect only after the owned process exits.
}

function scheduleFreefallReconnect() {
  if (shuttingDown || !freefallInteractiveEnabled || freefallRetryTimer) return;
  if (Date.now() - freefallStartedAt > 60_000) freefallRetryAttempt = 0;
  const delay = Math.min(30_000, 1000 * 2 ** Math.min(freefallRetryAttempt++, 5));
  freefallRetryTimer = setTimeout(() => {
    freefallRetryTimer = null;
    if (!shuttingDown && !startFreefallInteractiveBridge()) scheduleFreefallReconnect();
  }, delay);
}

function startFreefallInteractiveBridge() {
  if (shuttingDown || !freefallInteractiveEnabled) return false;
  if (freefallBridgeChild && freefallBridgeChild.exitCode === null) return true;
  if (!fs.existsSync(freefallInteractiveScript)) {
    if (debug) writeBody(color(ansi.yellow, ' freefall: script de bridge interativo ausente'));
    return false;
  }
  if (!process.env.RDC_FREEFALL_COMMAND && !fs.existsSync(freefallManagedRuntime)) {
    if (debug) writeBody(color(ansi.yellow, ' freefall: runtime não instalado'));
    return false;
  }

  fs.mkdirSync(freefallInteractiveDir, { recursive: true });
  const launched = spawn(process.execPath, [freefallInteractiveScript], {
    cwd: root,
    env: {
      ...process.env,
      RDC_FREEFALL_COMMAND: freefallRuntime,
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  freefallBridgeChild = launched;
  freefallStartedAt = Date.now();

  launched.stdout?.setEncoding('utf8');
  launched.stdout?.on('data', chunk => {
    if (debug && freefallBridgeChild === launched) {
      for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) {
        writeBody(color(ansi.gray, ' [freefall] ' + cleanAnsi(line)));
      }
    }
  });
  launched.stderr?.setEncoding('utf8');
  launched.stderr?.on('data', chunk => {
    if (debug && freefallBridgeChild === launched) {
      for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) {
        writeBody(color(ansi.gray, ' [freefall] ' + cleanAnsi(line)));
      }
    }
  });

  launched.on('error', error => {
    if (freefallBridgeChild !== launched) return;
    freefallBridgeChild = null;
    writeBody(color(ansi.red, ' freefall bridge: ' + String(error)));
    scheduleFreefallReconnect();
    drawChrome(true);
  });

  launched.on('exit', code => {
    if (freefallBridgeChild !== launched) return;
    freefallBridgeChild = null;
    if (!shuttingDown && code !== 0) {
      writeBody(color(ansi.yellow, ` freefall bridge encerrou (exit ${code ?? '?'})`));
    }
    scheduleFreefallReconnect();
    drawChrome(true);
  });

  drawChrome(true);
  return true;
}

function stopFreefallInteractiveBridge() {
  if (freefallRetryTimer) clearTimeout(freefallRetryTimer);
  freefallRetryTimer = null;
  const active = freefallBridgeChild;
  freefallBridgeChild = null;
  if (active?.pid) killProcessTree(active.pid);
  drawChrome(true);
}

function startVoice(once = false, ptt = false) {
  if (voiceChild && voiceChild.exitCode === null) {
    printVoiceStatus();
    return true;
  }

  if (!fs.existsSync(voicePython) || !fs.existsSync(voiceScript)) {
    voiceState = 'setup';
    voiceDetail = !fs.existsSync(voicePython)
      ? 'runtime ausente; execute scripts/setup-voice.ps1'
      : 'listener ausente';
    drawChrome(true);
    writeBody(color(ansi.yellow, ' voice setup: ' + voiceDetail));
    return false;
  }

  fs.mkdirSync(voiceDir, { recursive: true });
  voiceState = 'starting';
  voiceStopping = false;
  voiceDetail = 'iniciando listener';
  voiceStdoutBuffer = '';
  drawChrome(true);

  const args = [
    voiceScript,
    '--status-file', voiceStatusFile,
    '--wake-word', voiceWakeWord,
    '--model', voiceModel,
    '--language', process.env.RDC_VOICE_LANGUAGE || 'pt',
  ];
  if (once) args.push('--once');
  if (ptt) args.push('--ptt');
  if (voiceDevice) args.push('--device', voiceDevice);
  if (process.env.RDC_VOICE_THRESHOLD) args.push('--threshold', process.env.RDC_VOICE_THRESHOLD);

  let launched;
  try {
    launched = spawn(voicePython, args, {
      cwd: root,
      env: process.env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    voiceState = 'error';
    voiceDetail = String(error);
    drawChrome(true);
    writeBody(color(ansi.red, ' voice: ' + voiceDetail));
    return false;
  }

  voiceChild = launched;

  launched.stdout.setEncoding('utf8');
  launched.stdout.on('data', chunk => {
    if (voiceChild !== launched) return;
    voiceStdoutBuffer += chunk;
    const lines = voiceStdoutBuffer.split(/\r?\n/);
    voiceStdoutBuffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        handleVoiceEvent({ ...JSON.parse(line), once, ptt });
      } catch {
        if (debug) writeBody(color(ansi.gray, ' [voice] ' + cleanAnsi(line)));
      }
    }
  });

  launched.stderr.setEncoding('utf8');
  launched.stderr.on('data', chunk => {
    if (debug && voiceChild === launched) {
      for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) {
        writeBody(color(ansi.gray, ' [voice] ' + cleanAnsi(line)));
      }
    }
  });

  launched.on('error', error => {
    if (voiceChild !== launched) return;
    voiceState = 'error';
    voiceDetail = String(error);
    drawChrome(true);
  });

  launched.on('exit', code => {
    if (voiceChild !== launched) return;
    voiceChild = null;
    if (voiceStopping || code === 0) {
      voiceState = 'off';
      voiceDetail = '';
    } else {
      voiceState = 'error';
      voiceDetail = `listener encerrou (exit ${code ?? '?'})`;
      writeBody(color(ansi.red, ' voice: ' + voiceDetail));
    }
    voiceStopping = false;
    drawChrome(true);
  });

  return true;
}

function stopVoice() {
  if (!voiceChild) {
    voiceState = 'off';
    voiceDetail = '';
    drawChrome(true);
    return;
  }
  const active = voiceChild;
  voiceChild = null;
  voiceStopping = true;
  if (active.pid) killProcessTree(active.pid);
  voiceState = 'off';
  voiceDetail = '';
  drawChrome(true);
  writeBody(color(ansi.gray, ' voice desativada'));
}

function listVoiceDevices() {
  if (!fs.existsSync(voicePython) || !fs.existsSync(voiceScript)) {
    voiceState = 'setup';
    voiceDetail = 'runtime ausente; execute scripts/setup-voice.ps1';
    drawChrome(true);
    writeBody(color(ansi.yellow, ' voice setup: ' + voiceDetail));
    return;
  }
  const result = spawnSync(voicePython, [
    voiceScript,
    '--status-file', voiceStatusFile,
    '--list-devices',
  ], {
    cwd: root,
    env: process.env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  });
  if (result.error || result.status !== 0) {
    writeBody(color(ansi.red, ' voice devices: ' + (result.error?.message || result.stderr || 'falha')));
    return;
  }
  writeBody(color(ansi.cyan, ' VOICE DEVICES'));
  for (const line of String(result.stdout || '').split(/\r?\n/).filter(Boolean)) {
    try {
      const item = JSON.parse(line);
      writeBody(`    [${item.index}] ${item.name} · ${item.sampleRate}Hz · ${item.inputChannels}ch`);
    } catch {}
  }
}

function handleLocalChatCommand(text) {
  const trimmed = String(text || '').trim();
  if (/^\/freefall(?:\s+status)?$/i.test(trimmed)) {
    try {
      const status = JSON.parse(fs.readFileSync(freefallInteractiveStatusFile, 'utf8'));
      writeBody(' FREEFALL · ' + freefallInteractiveStatus());
      writeBody(`    Fila: ${status.queueDepth ?? 0} | Processando: ${status.processing ? 'sim' : 'não'} | Parando: ${status.stopping ? 'sim' : 'não'}`);
      const metrics = status.metrics;
      if (metrics) {
        writeBody(`    RPC finalizadas: ${metrics.completed} | Falhas: ${metrics.failed}`);
        writeBody(`    Média fila: ${metrics.averageQueueMs ?? '-'} ms | Execução: ${metrics.averageExecutionMs ?? '-'} ms`);
        if (metrics.last) writeBody(`    Última: ${metrics.last.tool} | Fila: ${metrics.last.queueMs} ms | RPC: ${metrics.last.executionMs} ms`);
      }
      const recovered = Array.isArray(status.recoveredRequests) ? status.recoveredRequests : [];
      writeBody(`    Recuperadas: ${recovered.length}`);
      for (const item of recovered.slice(-10)) {
        writeBody(`    ${String(item.id).slice(0, 40)} · ${String(item.tool).slice(0, 40)} · ${item.state === 'not_started' ? 'não iniciada' : 'resultado desconhecido'}`);
      }
    } catch {
      writeBody(' Freefall: status indisponível.');
    }
    return true;
  }
  if (!/^\/voice(?:\s|$)/i.test(trimmed)) return false;

  const parts = trimmed.split(/\s+/);
  const action = (parts[1] || 'status').toLowerCase();
  const value = parts.slice(2).join(' ').trim();

  if (action === 'ptt') {
    if (voiceChild) {
      writeBody(' voice: use /voice off antes de ativar F8');
      return true;
    }
    startVoice(false, true);
    return true;
  }
  if (action === 'talk') {
    if (voiceChild) {
      writeBody(color(ansi.yellow, ' voice: encerre a captura atual com /voice off'));
      return true;
    }
    startVoice(true);
    return true;
  }
  if (action === 'on' || action === 'start') {
    startVoice();
    return true;
  }
  if (action === 'off' || action === 'stop') {
    stopVoice();
    return true;
  }
  if (action === 'status') {
    printVoiceStatus();
    return true;
  }
  if (action === 'devices') {
    listVoiceDevices();
    return true;
  }
  if (action === 'wake') {
    if (!value) {
      writeBody(color(ansi.yellow, ' uso: /voice wake <palavra>'));
      return true;
    }
    const wasRunning = Boolean(voiceChild);
    if (wasRunning) stopVoice();
    voiceWakeWord = value.toLowerCase() === 'off' ? '' : value;
    writeBody(color(ansi.gray, ` wake word: ${voiceWakeWord || 'desativada'}`));
    if (wasRunning) startVoice();
    drawChrome(true);
    return true;
  }
  if (action === 'device') {
    const wasRunning = Boolean(voiceChild);
    if (wasRunning) stopVoice();
    voiceDevice = value;
    writeBody(color(ansi.gray, ` voice device: ${voiceDevice || 'auto'}`));
    if (wasRunning) startVoice();
    drawChrome(true);
    return true;
  }
  if (action === 'model') {
    if (!value) {
      writeBody(color(ansi.yellow, ' uso: /voice model <tiny|base|small|...>'));
      return true;
    }
    const wasRunning = Boolean(voiceChild);
    if (wasRunning) stopVoice();
    voiceModel = value;
    writeBody(color(ansi.gray, ` voice model: ${voiceModel}`));
    if (wasRunning) startVoice();
    drawChrome(true);
    return true;
  }

  writeBody(color(
    ansi.gray,
    ' /voice talk | on | off | status | devices | device <id/nome> | wake <palavra|off> | model <nome>'
  ));
  return true;
}


function wrapAssistantText(text) {
  const width = Math.max(28, terminalCols() - 8);
  const source = cleanAnsi(String(text ?? '')).replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const out = [];

  for (const rawLine of source.split('\n')) {
    if (!rawLine.trim()) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }

    const bullet = rawLine.match(/^(\s*(?:[-*+] |\d+[.)] ))(.*)$/);
    const firstPrefix = bullet ? bullet[1] : '';
    const hangingPrefix = bullet ? ' '.repeat(firstPrefix.length) : '';
    const words = (bullet ? bullet[2] : rawLine.trim()).split(/\s+/);
    let line = firstPrefix;

    for (const word of words) {
      const spacer = line.trim().length ? ' ' : '';
      if ((line + spacer + word).length > width && line.trim().length) {
        out.push(line);
        line = hangingPrefix + word;
      } else {
        line += spacer + word;
      }
    }
    out.push(line);
  }

  while (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function animateAssistantReply(text) {
  const lines = wrapAssistantText(text);
  const totalChars = lines.reduce((sum, line) => sum + Array.from(line).length, 0);
  const charsPerTick = Math.max(1, Math.ceil(totalChars / 420));

  writeBody('');
  writeBody(' ' + color(ansi.green, 'ASSISTANT'));

  for (const line of lines) {
    if (!line) {
      pushHistoryLine('');
      renderViewport();
      await sleep(55);
      continue;
    }

    const chars = Array.from(line);
    const historyIndex = historyLines.length;
    historyLines.push('    ');
    followTail = true;

    for (let index = 0; index < chars.length; index += charsPerTick) {
      const visible = chars.slice(0, Math.min(chars.length, index + charsPerTick)).join('');
      historyLines[historyIndex] = '    ' + visible + color(ansi.dim, '▌');
      renderViewport();

      const last = visible.at(-1);
      await sleep(/[.!?;:,]/.test(last || '') ? 28 : 14);
    }

    historyLines[historyIndex] = '    ' + chars.join('');
    renderViewport();
    await sleep(20);
  }

  writeBody('');
}

async function drainAssistantReplies() {
  if (assistantTyping) return;
  assistantTyping = true;
  try {
    while (assistantReplyQueue.length) {
      const reply = assistantReplyQueue.shift();
      await animateAssistantReply(reply.text);
    }
  } finally {
    assistantTyping = false;
  }
}

function queueAssistantReply(reply) {
  assistantReplyQueue.push(reply);
  void drainAssistantReplies();
}


function pollTerminalAcks() {
  if (!fs.existsSync(chatAcksFile)) return;
  const stat = fs.statSync(chatAcksFile);
  if (stat.size <= ackOffset) return;

  const fd = fs.openSync(chatAcksFile, 'r');
  try {
    const length = stat.size - ackOffset;
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, ackOffset);
    ackOffset = stat.size;

    const combined = partialAckLine + buffer.toString('utf8');
    const lines = combined.split(/\r?\n/);
    partialAckLine = lines.pop() || '';

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const ack = JSON.parse(line);
        if (!ack?.messageId) continue;
        setChatMessageStatus(String(ack.messageId), 'waiting');
      } catch {}
    }
  } finally {
    fs.closeSync(fd);
  }
}

function checkChatMessageTimeouts() {
  const now = Date.now();

  for (const state of chatMessageStates.values()) {
    if (state.status === 'pending' && now - state.createdAt >= CHAT_PENDING_TIMEOUT_MS) {
      setChatMessageStatus(state.id, 'error');
      continue;
    }

    if (
      state.status === 'waiting' &&
      state.acknowledgedAt &&
      now - state.acknowledgedAt >= CHAT_RESPONSE_TIMEOUT_MS
    ) {
      setChatMessageStatus(state.id, 'error');
    }
  }
}

function pollTerminalReplies() {
  if (!fs.existsSync(chatRepliesFile)) return;
  const stat = fs.statSync(chatRepliesFile);
  if (stat.size <= replyOffset) return;

  const fd = fs.openSync(chatRepliesFile, 'r');
  try {
    const length = stat.size - replyOffset;
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, replyOffset);
    replyOffset = stat.size;
    const combined = partialReplyLine + buffer.toString('utf8');
    const lines = combined.split(/\r?\n/);
    partialReplyLine = lines.pop() || '';

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const reply = JSON.parse(line);
        if (!reply?.text) continue;
        if (reply.messageId) setChatMessageStatus(String(reply.messageId), 'received');
        queueAssistantReply({
          messageId: reply.messageId,
          text: String(reply.text),
        });
      } catch {}
    }
  } finally {
    fs.closeSync(fd);
  }
}

function handleChatInputKey(key) {
  if (!chatInputMode) return false;

  if (key === '\u001b') {
    chatInputMode = false;
    chatInput = '';
    drawChrome(true);
    return true;
  }

  if (key === '\r' || key === '\n') {
    const text = chatInput.trim();
    chatInputMode = false;
    chatInput = '';
    drawChrome(true);
    if (text && !handleLocalChatCommand(text)) enqueueTerminalMessage(text);
    return true;
  }

  if (key === '\u007f' || key === '\b') {
    chatInput = chatInput.slice(0, -1);
    drawChrome(true);
    return true;
  }

  if (!key.startsWith('\u001b') && key >= ' ' && key !== '\u007f') {
    chatInput += key;
    drawChrome(true);
    return true;
  }

  return true;
}

function headline(icon, event, label, extra = '') {
  const ts = color(ansi.gray, time(event.timestamp));
  const tool = color(ansi.cyan, label);
  const suffix = extra ? color(ansi.dim, ' · ' + extra) : '';
  return ` ${icon} ${ts}  ${color(ansi.bold, 'AGENT')}  ${tool}${suffix}`;
}

function printCode(text, prefix = '    ') {
  const value = cleanAnsi(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (const line of value.split('\n')) {
    writeBody(prefix + line);
  }
}

function commandOutput(text) {
  return cleanAnsi(text)
    .replace(/^Process started with PID[^\n]*\n?/im, '')
    .replace(/^Initial output:\s*\n?/im, '')
    .replace(/^✅ Process[^\n]*$/gim, '')
    .replace(/^⏳ Process[^\n]*$/gim, '')
    .replace(/^\[executed on device:[^\n]*$/gim, '')
    .replace(/^\[Reading [^\n]*\]\s*\n?/im, '')
    .trimEnd();
}

function printWifi(event) {
  const tool = event.tool;
  let data;
  try {
    data = JSON.parse(event.result?.textPreview || '{}');
  } catch {
    writeBody(headline(color(ansi.green, '✓'), event, tool, duration(event.durationMs)));
    printCode(event.result?.textPreview || '', '    ');
    writeBody('');
    return;
  }

  writeBody(headline(color(ansi.green, '✓'), event, tool, duration(event.durationMs)));

  if (tool === 'wifi_list_networks' && Array.isArray(data.networks)) {
    writeBody('    ' + color(ansi.dim, 'redes próximas') + '  ' + color(ansi.bold, String(data.networkCount ?? data.networks.length)));
    for (const network of data.networks) {
      const best = Array.isArray(network.bssids)
        ? [...network.bssids].sort((a, b) => (b.signal ?? -1) - (a.signal ?? -1))[0]
        : undefined;
      const ssid = network.ssid || '<oculta>';
      const signal = best?.signal !== undefined ? String(best.signal).padStart(3) + '%' : ' --%';
      const channel = best?.channel !== undefined ? 'ch ' + String(best.channel).padEnd(3) : 'ch -- ';
      const security = network.authentication || network.encryption || '';
      writeBody('      ' + color(ansi.cyan, '●') + ' ' + ssid);
      writeBody('        ' + color(ansi.dim, signal + '  ' + channel + '  ' + security));
      if (best?.bssid) writeBody('        ' + color(ansi.gray, 'BSSID ' + best.bssid + (best.radioType ? ' · ' + best.radioType : '')));
    }
  } else if (tool === 'wifi_status') {
    if (data.state) writeBody('    ' + color(ansi.dim, 'estado ') + data.state);
    if (data.ssid) writeBody('    ' + color(ansi.dim, 'ssid   ') + color(ansi.bold, data.ssid));
    if (data.signal !== undefined) writeBody('    ' + color(ansi.dim, 'sinal  ') + data.signal + '%');
    if (data.channel !== undefined) writeBody('    ' + color(ansi.dim, 'canal  ') + data.channel);
    if (data.radioType) writeBody('    ' + color(ansi.dim, 'rádio  ') + data.radioType);
  }

  writeBody('');
}

const CHAT_BRIDGE_TOOLS = new Set([
  'rdc_chat_bridge',
  'rdc_terminal_next_message',
  'rdc_terminal_ack_message',
  'rdc_terminal_reply',
]);

function printStart(event) {
  if (!debug && (event.origin === 'ui' || CHAT_BRIDGE_TOOLS.has(event.tool))) return;

  const args = event.args || {};
  const icon = color(ansi.yellow, '●');

  if (event.category === 'wifi') {
    writeBody(headline(icon, event, event.tool));
    writeBody('    ' + color(ansi.dim, event.tool === 'wifi_status' ? 'consultando interface Wi‑Fi...' : 'procurando redes Wi‑Fi próximas...'));
    return;
  }

  if (event.category === 'terminal') {
    writeBody(headline(icon, event, event.tool));
    const command = typeof args.command === 'string' ? args.command : event.target || '';
    if (command) {
      writeBody('    ' + color(ansi.green, '❯') + ' ' + color(ansi.white, command));
    }
    return;
  }

  if (event.category === 'ssh') {
    writeBody(headline(icon, event, event.tool));
    const target = event.ssh?.rawTarget || event.target || '';
    if (target) writeBody('    ' + color(ansi.green, '❯') + ' ssh ' + target);
    return;
  }

  if (event.category === 'browser') {
    writeBody(headline(icon, event, event.tool));
    const visibleArgs = Object.fromEntries(
      Object.entries(args).filter(([key]) => key !== 'origin')
    );
    if (Object.keys(visibleArgs).length) {
      writeBody('    ' + color(ansi.dim, 'chrome'));
      printCode(JSON.stringify(visibleArgs, null, 2), '      ');
    }
    return;
  }

  if (event.category === 'file') {
    writeBody(headline(icon, event, event.tool));
    const target = event.target || args.path || args.file_path || args.source || '';
    if (target) writeBody('    ' + color(ansi.dim, 'arquivo ') + target);

    if (event.tool === 'write_file' && typeof args.content === 'string') {
      writeBody('    ' + color(ansi.dim, 'conteúdo'));
      printCode(args.content, '      ');
    } else if (event.tool === 'edit_block') {
      if (typeof args.old_string === 'string') {
        writeBody('    ' + color(ansi.red, '− anterior'));
        printCode(args.old_string, '      ');
      }
      if (typeof args.new_string === 'string') {
        writeBody('    ' + color(ansi.green, '+ novo'));
        printCode(args.new_string, '      ');
      }
    }
    return;
  }

  writeBody(headline(icon, event, event.tool));
  const keys = Object.keys(args).filter(key => key !== 'origin');
  if (keys.length) printCode(JSON.stringify(args, null, 2), '    ');
}

function printFinish(event) {
  if (!debug && (event.origin === 'ui' || CHAT_BRIDGE_TOOLS.has(event.tool))) return;

  if (event.category === 'wifi' && event.status === 'success') {
    printWifi(event);
    return;
  }

  const ok = event.status === 'success';
  const icon = color(ok ? ansi.green : ansi.red, ok ? '✓' : '✗');
  const label = ok ? 'concluído' : 'falhou';
  writeBody('    ' + icon + ' ' + color(ok ? ansi.green : ansi.red, label) +
    (event.durationMs !== undefined ? color(ansi.dim, ' · ' + duration(event.durationMs)) : ''));

  const text = event.result?.textPreview || '';

  if (!ok) {
    if (text) printCode(text, '      ');
    writeBody('');
    return;
  }

  if (event.category === 'terminal' || event.category === 'ssh') {
    const output = commandOutput(text);
    if (output) {
      writeBody('    ' + color(ansi.dim, 'saída'));
      printCode(output, '      ');
    }
    writeBody('');
    return;
  }

  if (event.category === 'browser') {
    const output = commandOutput(text);
    if (output) {
      writeBody('    ' + color(ansi.dim, 'resultado'));
      printCode(output, '      ');
    }
    writeBody('');
    return;
  }

  if (event.category === 'file') {
    if (['read_file', 'read_multiple_files', 'list_directory', 'get_file_info'].includes(event.tool)) {
      const output = commandOutput(text);
      if (output) {
        writeBody('    ' + color(ansi.dim, 'resultado'));
        printCode(output, '      ');
      }
    }
    writeBody('');
    return;
  }

  if (text && debug) {
    writeBody('    ' + color(ansi.dim, 'resultado'));
    printCode(text, '      ');
  }
  writeBody('');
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
  for (const event of readNewEvents()) {
    if (!debug && CHAT_BRIDGE_TOOLS.has(event.tool)) continue;

    if (event.status === 'started') {
      sessionStats.started += 1;
      sessionStats.currentTool = event.tool;
      sessionStats.currentSince = Date.now();
      printStart(event);
    } else {
      if (event.status === 'success') sessionStats.success += 1;
      if (event.status === 'error') sessionStats.error += 1;
      sessionStats.lastTool = event.tool;
      sessionStats.lastDuration = event.durationMs;
      if (sessionStats.currentTool === event.tool) {
        sessionStats.currentTool = 'idle';
        sessionStats.currentSince = 0;
      }
      printFinish(event);
    }
    drawChrome(true);
  }
}

function checkHealth() {
  if (demo || shuttingDown) return;

  chromeState = process.env.RDC_CHROME_BROWSER_URL || fs.existsSync(chromeDevToolsPortFile)
    ? 'ready'
    : 'setup';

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

  if (voiceChild) stopVoice();
  stopFreefallInteractiveBridge();
  if (child?.pid) killProcessTree(child.pid);

  try {
    if (fs.existsSync(pidFile) && Number(fs.readFileSync(pidFile, 'utf8').trim()) === process.pid) {
      fs.unlinkSync(pidFile);
    }
  } catch {}

  try {
    if (fs.existsSync(chatActiveSessionFile)) {
      const active = JSON.parse(fs.readFileSync(chatActiveSessionFile, 'utf8'));
      if (active?.sessionId === chatSessionId) fs.unlinkSync(chatActiveSessionFile);
    }
  } catch {}

  if (tty) {
    process.stdout.write('\x1b[r' + ansi.show + ansi.altOff);
  }
  process.exit(code);
}

function runDemo() {
  if (tty) setupScreen();

  printStart({
    id: '1',
    timestamp: new Date().toISOString(),
    tool: 'start_process',
    status: 'started',
    category: 'terminal',
    args: { command: 'Get-ChildItem C:\\Users\\maico\\Documents\\Projects' },
  });
  printFinish({
    id: '1',
    timestamp: new Date().toISOString(),
    tool: 'start_process',
    status: 'success',
    category: 'terminal',
    durationMs: 734,
    result: { textPreview: 'MobileFiberOps\ntrackingViaFiber\napp-isp\napi-hub\nn8n\npainel-isp' },
  });
  printWifi({
    id: '2',
    timestamp: new Date().toISOString(),
    tool: 'wifi_list_networks',
    status: 'success',
    category: 'wifi',
    durationMs: 412,
    result: {
      textPreview: JSON.stringify({
        networkCount: 2,
        networks: [
          { ssid: 'ViaFiber-5G', authentication: 'WPA2-Personal', bssids: [{ signal: 92, channel: 44, bssid: 'AA:BB:CC:DD:EE:FF', radioType: '802.11ax' }] },
          { ssid: 'Guest', authentication: 'Open', bssids: [{ signal: 51, channel: 6, bssid: '11:22:33:44:55:66', radioType: '802.11n' }] },
        ],
      }),
    },
  });

  if (!tty) process.exit(0);
}

if (demo) {
  runDemo();
  if (tty) {
    process.stdin.setRawMode?.(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', key => {
      if (key === '\u0003' || key.toLowerCase() === 'q') cleanup(0);
      if (handleNavigationKey(key)) return;
    });
  }
} else {
  if (!process.env.CONTROL_PLANE_API_KEY) {
    console.error('RDC sem autenticação. Use: rdc login');
    process.exit(2);
  }

  if (tty) setupScreen();

  const raw = fs.createWriteStream(rawFile, { flags: 'a' });

  child = spawn(tunnelExe, ['run', '--profile-file', profileFile], {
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
    stream.on('data', chunk => {
      raw.write(chunk);
      for (const line of chunk.split(/\r?\n/).filter(Boolean)) {
        lastTunnelLine = line;
        if (/stdio MCP command started/i.test(line)) mcpState = 'ready';
        if (/stdio MCP command exited|stdio MCP command failed/i.test(line)) mcpState = 'stopped';
        if (/tunnel-client started/i.test(line)) {
          healthDetail = 'control plane conectado; validando readiness...';
        }
      }
      drawChrome();
      if (debug && lastTunnelLine) {
        writeBody(color(ansi.gray, '    [tunnel] ' + cleanAnsi(lastTunnelLine)));
      }
    });
  }

  child.on('exit', code => {
    tunnelState = 'offline';
    mcpState = 'stopped';
    healthDetail = `tunnel-client finalizado (exit ${code ?? '?'})`;
    drawChrome(true);
    writeBody(color(ansi.red, ' ✗ tunnel finalizado'));
    if (!tty) setTimeout(() => cleanup(code ?? 1), 200);
  });

  if (tty) {
    process.stdin.setRawMode?.(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', key => {
      if (handleChatInputKey(key)) return;
      if (key === '\u0003' || key.toLowerCase() === 'q') cleanup(0);
      if (key.toLowerCase() === 'i') {
        chatInputMode = true;
        chatInput = '';
        drawChrome(true);
        return;
      }
      if (key.toLowerCase() === 't') {
        if (!voiceChild) startVoice(true);
        else printVoiceStatus();
        return;
      }
      if (key.toLowerCase() === 'v') {
        if (voiceChild) stopVoice();
        else startVoice();
        return;
      }
      if (handleNavigationKey(key)) return;
      if (key.toLowerCase() === 'd') {
        debug = !debug;
        drawChrome(true);
        writeBody(color(ansi.gray, ` debug ${debug ? 'ativado' : 'desativado'}`));
      }
    });

    process.stdout.on('resize', () => {
      process.stdout.write('\x1b[r');
      process.stdout.write(`\x1b[${BODY_TOP};${bodyBottom()}r`);
      drawChrome(true);
      renderViewport();
    });
  }

  startFreefallInteractiveBridge();
  if (voiceRequested) startVoice();

  checkHealth();
  const healthTimer = setInterval(() => {
    checkFreefallWatchdog();
    checkHealth();
  }, 1000);
  const eventTimer = setInterval(pollEvents, 120);
  const ackTimer = setInterval(pollTerminalAcks, 120);
  const replyTimer = setInterval(pollTerminalReplies, 120);
  const chatTimeoutTimer = setInterval(checkChatMessageTimeouts, 500);

  process.on('SIGINT', () => cleanup(0));
  process.on('SIGTERM', () => cleanup(0));
  process.on('exit', () => {
    clearInterval(healthTimer);
    clearInterval(eventTimer);
    clearInterval(ackTimer);
    clearInterval(replyTimer);
    clearInterval(chatTimeoutTimer);
    try { raw.end(); } catch {}
  });
}
