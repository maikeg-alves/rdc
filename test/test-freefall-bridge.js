import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { runIfMain } from './helpers/run-if-main.js';

async function waitFor(read) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try { const value = await read(); if (value) return value; } catch {}
    await sleep(25);
  }
  throw new Error('Timed out waiting for isolated bridge');
}
export async function runTests() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rdc-freefall-test-'));
  const previous = path.join(root, 'sessions', 'historical-test');
  await fs.mkdir(path.join(previous, 'responses'), { recursive: true });
  const records = [{ id: 'queued-test-001', state: 'queued' }, { id: 'started-test-001', state: 'started' }, { id: 'completed-test-001', state: 'started' }];
  await fs.writeFile(path.join(previous, 'journal.jsonl'), records.map(record => JSON.stringify({ ...record, tool: 'freefall_echo' })).join('\n') + '\n');
  await fs.writeFile(path.join(previous, 'responses', 'completed-test-001.json'), JSON.stringify({ id: 'completed-test-001', sessionId: 'historical-test', ok: true }));
  const bridge = spawn(process.execPath, [fileURLToPath(new URL('../scripts/rdc-freefall-interactive.mjs', import.meta.url))], {
    env: { ...process.env, RDC_FREEFALL_INTERACTIVE_DIR: root, RDC_FREEFALL_COMMAND: process.execPath,
      RDC_FREEFALL_ARGS: JSON.stringify([fileURLToPath(new URL('./fixtures/freefall-mock.mjs', import.meta.url))]), RDC_FREEFALL_ARCHIVE: '0' },
    stdio: 'ignore'
  });
  const exited = once(bridge, 'exit');
  try {
    const status = await waitFor(async () => {
      const value = JSON.parse(await fs.readFile(path.join(root, 'status.json'), 'utf8'));
      return value.state === 'online' && value;
    });
    assert.deepEqual(status.recoveredRequests.map(({ id, state }) => ({ id, state })), [{ id: 'queued-test-001', state: 'not_started' }, { id: 'started-test-001', state: 'unknown_outcome' }]);
    assert.equal(status.retention.protectedSessions, 1);
    const request = { id: 'echo-test-001', sessionId: status.sessionId, tool: 'freefall_echo', arguments: { text: 'ação' }, deadline: Date.now() + 10000 };
    const send = value => fs.appendFile(status.requestsPath, JSON.stringify(value) + '\n');
    const response = id => waitFor(async () => JSON.parse(await fs.readFile(path.join(status.responsesDir, id + '.json'), 'utf8')));
    await send(request);
    const first = await response(request.id);
    assert.equal(first.ok, true);
    assert.deepEqual(JSON.parse(first.result.content[0].text), { calls: 1, arguments: request.arguments });
    await send(request);
    await send({ ...request, id: 'expired-test-001', deadline: Date.now() - 1 });
    assert.equal((await response('expired-test-001')).outcomeUnknown, false);
    await send({ ...request, id: 'echo-test-002' });
    const second = await response('echo-test-002');
    assert.equal(JSON.parse(second.result.content[0].text).calls, 2);
    const slow = { ...request, id: 'slow-test-001', arguments: { delayMs: 1500 }, deadline: Date.now() + 10000 };
    await send(slow);
    await waitFor(async () => (await fs.readFile(path.join(path.dirname(status.requestsPath), 'journal.jsonl'), 'utf8')).includes('"id":"slow-test-001","state":"started"'));
    await fs.appendFile(status.requestsPath, [ { ...request, id: 'cancel-test-001', deadline: Date.now() + 10000 }, { ...request, id: 'stop-test-001', tool: 'freefall_stop', deadline: Date.now() + 10000 } ].map(value => JSON.stringify(value)).join('\n') + '\n');
    const cancelled = await response('cancel-test-001');
    assert.equal(cancelled.ok, false);
    assert.match(cancelled.error, /Cancelled before execution/);
    assert.equal((await response('stop-test-001')).ok, true);
    assert.equal((await response(slow.id)).ok, true);
    await send({ ...request, id: 'timeout-test-001', arguments: { delayMs: 2000 }, deadline: Date.now() + 700 });
    const timedOut = await response('timeout-test-001');
    assert.equal(timedOut.ok, false);
    assert.equal(timedOut.outcomeUnknown, true);
    console.log('Freefall isolated bridge: recovery, echo, UTF-8, deduplication, expiration, stop and timeout passed');
  } finally {
    if (bridge.exitCode === null) bridge.kill();
    await exited;
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
runIfMain(import.meta.url, runTests);
