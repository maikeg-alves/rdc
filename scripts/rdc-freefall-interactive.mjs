#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { createInterface } from 'node:readline';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const home = os.homedir();
const root = process.env.RDC_FREEFALL_INTERACTIVE_DIR ? path.resolve(process.env.RDC_FREEFALL_INTERACTIVE_DIR) : path.join(home, '.rdc', 'freefall-interactive');
const sessionsRoot = path.join(root, 'sessions');
const statusPath = path.join(root, 'status.json');
const managedCommand = path.join(home, '.rdc', 'freefall', '.venv', 'Scripts', 'freefall.exe');
const command = process.env.RDC_FREEFALL_COMMAND?.trim() || managedCommand;
const args = (() => {
  if (!process.env.RDC_FREEFALL_ARGS) return ['mcp'];
  try {
    const parsed = JSON.parse(process.env.RDC_FREEFALL_ARGS);
    return Array.isArray(parsed) && parsed.every(value => typeof value === 'string') ? parsed : ['mcp'];
  } catch {
    return ['mcp'];
  }
})();

const sessionId = Date.now().toString(36) + '-' + randomUUID().slice(0, 8);
const sessionDir = path.join(sessionsRoot, sessionId);
const requestsPath = path.join(sessionDir, 'requests.jsonl');
const responsesDir = path.join(sessionDir, 'responses');
const toolsPath = path.join(sessionDir, 'tools.json');
const journalPath = path.join(sessionDir, 'journal.jsonl');
let recoveredRequests = [];
const retention = { minimumAgeDays: 30, eligibleSessions: 0, protectedSessions: 0, archiveEnabled: process.env.RDC_FREEFALL_ARCHIVE === '1', archivedSessions: 0, archiveErrors: 0 };
const metrics = { completed: 0, failed: 0, queueMs: 0, executionMs: 0, last: null };

let running = true;
let requestOffset = 0;
let requestPartial = '';
const requestDecoder = new StringDecoder('utf8');
let client;
let transport;
let tools = [];
let lastError = null;

function writeStatus(state, extra = {}) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(statusPath, JSON.stringify({
    state,
    sessionId,
    bridgePid: process.pid,
    freefallPid: transport?.pid ?? null,
    command,
    toolsCount: tools.length,
    queueDepth: pendingRequests.length,
    processing: drainingRequests,
    stopping: stoppingRequests,
    recoveredRequests: recoveredRequests.slice(-100),
    retention,
    retainedRequestIds: acceptedRequests.size,
    requestLogBytes: requestOffset,
    memoryRssBytes: process.memoryUsage.rss(),
    metrics: { ...metrics, averageQueueMs: metrics.completed ? Math.round(metrics.queueMs / metrics.completed) : null, averageExecutionMs: metrics.completed ? Math.round(metrics.executionMs / metrics.completed) : null },
    toolsPath,
    requestsPath,
    responsesDir,
    lastError,
    updatedAt: new Date().toISOString(),
    ...extra,
  }, null, 2));
}

function safeResponsePath(id) {
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(id)) {
    throw new Error('Invalid Freefall RPC request id.');
  }
  return path.join(responsesDir, id + '.json');
}

function journal(id, state, tool) {
  fs.appendFileSync(journalPath, JSON.stringify({ id, state, tool, at: new Date().toISOString() }) + '\n');
}

function hasConfirmedResponse(previous, id) {
  try {
    const response = JSON.parse(fs.readFileSync(path.join(previous, 'responses', id + '.json'), 'utf8'));
    return response.id === id && response.sessionId === path.basename(previous) && typeof response.ok === 'boolean' && response.outcomeUnknown !== true;
  } catch { return false; }
}

async function recoverPreviousRequests() {
  const recovered = [];
  for (const entry of fs.readdirSync(sessionsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === sessionId) continue;
    const previous = path.join(sessionsRoot, entry.name);
    const file = path.join(previous, 'journal.jsonl');
    if (!fs.existsSync(file)) continue;
    const states = new Map();
    let invalidJournal = false;
    const input = fs.createReadStream(file, { encoding: 'utf8' });
    const lines = createInterface({ input, crlfDelay: Infinity });
    for await (const line of lines) {
      try {
        const record = JSON.parse(line);
        if (typeof record.id !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(record.id) || !['queued', 'started'].includes(record.state)) { invalidJournal = true; continue; }
        states.set(record.id, record);
      } catch { if (line.trim()) invalidJournal = true; }
    }
    for (const id of states.keys()) if (hasConfirmedResponse(previous, id)) states.delete(id);
    const age = Date.now() - fs.statSync(file).mtimeMs;
    if (invalidJournal || states.size > 0) retention.protectedSessions++;
    else if (age >= retention.minimumAgeDays * 86400000) {
      retention.eligibleSessions++;
      if (retention.archiveEnabled && /^[a-z0-9]+-[a-f0-9]{8}$/.test(entry.name)) {
        try {
          const archiveRoot = path.join(root, 'archive');
          fs.mkdirSync(archiveRoot, { recursive: true });
          const destination = path.join(archiveRoot, entry.name);
          if (fs.existsSync(destination)) throw new Error('Archive destination already exists');
          // Rename on the same volume preserves the complete session for manual restoration.
          fs.renameSync(previous, destination);
          retention.archivedSessions++;
        } catch { retention.archiveErrors++; }
      }
    }
    for (const record of states.values()) {
      if (!/^[a-zA-Z0-9_-]{8,128}$/.test(record.id)) continue;
      if (hasConfirmedResponse(previous, record.id)) continue;
      recovered.push({ sessionId: entry.name, id: record.id, tool: record.tool, state: record.state === 'queued' ? 'not_started' : 'unknown_outcome' });
    }
  }
  return recovered;
}

function writeResponse(id, payload) {
  const target = safeResponsePath(id);
  const temp = target + '.tmp-' + process.pid;
  fs.writeFileSync(temp, JSON.stringify(payload));
  try {
    fs.renameSync(temp, target);
  } catch {
    fs.writeFileSync(target, JSON.stringify(payload));
    try { fs.unlinkSync(temp); } catch {}
  }
  // Persisted responses retain deduplication after releasing completed IDs.
  acceptedRequests.delete(id);
}

async function handleRequest(request) {
  const id = typeof request?.id === 'string' ? request.id : '';
  if (!id) return;
  let startedAt = null;
  let failed = false;
  const queueMs = Math.max(0, performance.now() - (request.acceptedAt ?? performance.now()));
  try {
    if (request.sessionId !== sessionId) {
      throw new Error('Freefall RPC session changed.');
    }
    const tool = typeof request.tool === 'string' ? request.tool : '';
    if (!tool) throw new Error('Missing Freefall tool name.');
    // Older RDC clients omit deadline; retain a bounded compatibility window.
    const deadline = request.deadline ?? (Date.parse(request.createdAt) + 30_000);
    if (!Number.isFinite(deadline) || deadline <= Date.now()) {
      throw new Error('Freefall RPC expired before execution; no action was started.');
    }
    const argumentsValue = request.arguments && typeof request.arguments === 'object' && !Array.isArray(request.arguments)
      ? request.arguments
      : {};
    journal(id, 'started', tool);
    startedAt = performance.now();
    const result = await client.callTool({ name: tool, arguments: argumentsValue }, undefined, { timeout: Math.max(1, deadline - Date.now()) });
    failed = result?.isError === true;
    writeResponse(id, {
      ok: true,
      id,
      sessionId,
      result,
      completedAt: new Date().toISOString(),
    });
  } catch (error) {
    failed = true;
    const message = error instanceof Error ? error.message : String(error);
    lastError = message;
    writeResponse(id, {
      ok: false,
      id,
      sessionId,
      error: message,
      outcomeUnknown: startedAt !== null,
      completedAt: new Date().toISOString(),
    });
  } finally {
    if (startedAt !== null) {
      const executionMs = Math.round(performance.now() - startedAt);
      metrics.completed++;
      if (failed) metrics.failed++;
      metrics.queueMs += queueMs;
      metrics.executionMs += executionMs;
      metrics.last = { tool: request.tool, queueMs: Math.round(queueMs), executionMs, failed };
    }
    if (running) writeStatus('online');
  }
}

// Keep polling while a mutation is running so stop can reach Freefall.
const pendingRequests = [];
const acceptedRequests = new Set();
let drainingRequests = false;
let stoppingRequests = false;

function rejectQueued(request, error) {
  writeResponse(request.id, { ok: false, id: request.id, sessionId, error, completedAt: new Date().toISOString() });
}

function reportQueueError(error) {
  lastError = error instanceof Error ? error.message : String(error);
  if (running) writeStatus('online');
}

async function drainRequests() {
  if (drainingRequests || stoppingRequests) return;
  drainingRequests = true;
  try {
    while (running && !stoppingRequests && pendingRequests.length) {
      await handleRequest(pendingRequests.shift());
    }
  } finally {
    drainingRequests = false;
  }
}

async function pollRequests() {
  let stat;
  try {
    stat = fs.statSync(requestsPath);
  } catch {
    return;
  }
  if (stat.size <= requestOffset) return;

  const length = Math.min(stat.size - requestOffset, 256 * 1024);
  const fd = fs.openSync(requestsPath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buffer, 0, length, requestOffset);
    requestOffset += bytesRead;
    requestPartial += requestDecoder.write(buffer.subarray(0, bytesRead));
  } finally {
    fs.closeSync(fd);
  }

  const lines = requestPartial.split(/\r?\n/);
  requestPartial = lines.pop() || '';
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const request = JSON.parse(line);
      if (!request || typeof request.id !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(request.id)) continue;
      if (request.sessionId !== sessionId) continue;
      if (acceptedRequests.has(request.id) || fs.existsSync(safeResponsePath(request.id))) continue;
      journal(request.id, 'queued', request.tool);
      acceptedRequests.add(request.id);
      request.acceptedAt = performance.now();
      const deadline = request.deadline ?? (Date.parse(request.createdAt) + 30_000);
      if (request.tool === 'freefall_stop' && request.sessionId === sessionId && Number.isFinite(deadline) && deadline > Date.now()) {
        if (stoppingRequests) {
          rejectQueued(request, 'Stop already in progress.');
          continue;
        }
        stoppingRequests = true;
        for (const queued of pendingRequests.splice(0)) rejectQueued(queued, 'Cancelled before execution by stop.');
        void handleRequest(request).catch(reportQueueError).finally(() => {
          stoppingRequests = false;
          void drainRequests().catch(reportQueueError);
        });
      } else if (stoppingRequests || pendingRequests.length >= 64) {
        rejectQueued(request, stoppingRequests ? 'Stop in progress; request not executed.' : 'Freefall queue full; request not executed.');
      } else {
        pendingRequests.push(request);
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      writeStatus('online');
    }
  }
  void drainRequests().catch(reportQueueError);
}

async function shutdown(code = 0) {
  if (!running) return;
  running = false;
  try {
    await client?.close();
  } catch {}
  writeStatus('offline');
  process.exit(code);
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

async function main() {
  if (!fs.existsSync(command)) {
    throw new Error('Freefall runtime not found: ' + command);
  }

  fs.mkdirSync(responsesDir, { recursive: true });
  fs.writeFileSync(requestsPath, '');
  writeStatus('starting');
  recoveredRequests = await recoverPreviousRequests();

  client = new Client({ name: 'rdc-freefall-interactive', version: '1.0.0' }, { capabilities: {} });
  transport = new StdioClientTransport({
    command,
    args,
    env: { ...process.env },
    stderr: 'pipe',
  });

  client.onclose = () => {
    if (!running) return;
    running = false;
    lastError = 'Freefall MCP transport closed; interrupted actions will not be replayed.';
    try { writeStatus('error'); } finally { process.exit(2); }
  };
  client.onerror = error => {
    lastError = String(error);
    if (running) writeStatus('error');
  };

  await client.connect(transport, { timeout: 15000 });
  const listed = await client.listTools(undefined, { timeout: 15000 });
  tools = listed.tools;
  fs.writeFileSync(toolsPath, JSON.stringify(tools, null, 2));
  writeStatus('online');

  const heartbeat = setInterval(() => {
    if (running) writeStatus('online');
  }, 1000);
  heartbeat.unref?.();

  let idleDelay = 40;
  while (running) {
    const previousOffset = requestOffset;
    await pollRequests();
    const active = drainingRequests || stoppingRequests || pendingRequests.length > 0;
    idleDelay = active || requestOffset !== previousOffset ? 40 : Math.min(200, idleDelay + 20);
    await new Promise(resolve => setTimeout(resolve, idleDelay));
  }
}

main().catch(error => {
  lastError = error instanceof Error ? error.message : String(error);
  try { writeStatus('error'); } catch {}
  process.stderr.write('[rdc-freefall-interactive] ' + lastError + '\n');
  process.exit(2);
});
