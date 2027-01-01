import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { validateNodes } from '../dist/node-coordinator-core.js';

test('rejects duplicate IDs and unsafe SSH aliases', () => {
  assert.throws(() => validateNodes([{ id: 'a', transport: 'local' }, { id: 'a', transport: 'local' }]));
  assert.throws(() => validateNodes([{ id: 'a', transport: 'ssh', host: '-oProxyCommand=x', remoteCommand: 'node x' }]));
});

test('routes independently and reports an unavailable node', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rdc-coordinator-test-'));
  const fixture = fileURLToPath(new URL('./node-coordinator-fixture.mjs', import.meta.url));
  const entry = fileURLToPath(new URL('../dist/node-coordinator.js', import.meta.url));
  // Give the fixtures different arguments so their identities are observable.
  const config = join(dir, 'nodes.json');
  await writeFile(config, JSON.stringify({ nodes: [
    { id: 'first', transport: 'local', command: process.execPath, args: [fixture, 'first'] },
    { id: 'second', transport: 'local', command: process.execPath, args: [fixture, 'second'] },
    { id: 'missing', transport: 'local', command: join(dir, 'missing-executable') }
  ] }));
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry],
    env: { ...process.env, RDC_NODES_CONFIG: config }, stderr: 'pipe' });
  transport.stderr?.resume();
  const client = new Client({ name: 'test', version: '1' }, { capabilities: {} });
  try {
    await client.connect(transport);
    const list = await client.listTools();
    assert.ok(list.tools.some(t => t.name === 'first__echo'));
    assert.ok(list.tools.some(t => t.name === 'second__echo'));
    const statuses = await client.callTool({ name: 'rdc_nodes_status', arguments: {} });
    const states = JSON.parse(statuses.content[0].text);
    assert.equal(states.find(n => n.id === 'first').state, 'online');
    assert.equal(states.find(n => n.id === 'second').state, 'online');
    assert.equal(states.find(n => n.id === 'missing').state, 'offline');
    const result = await client.callTool({ name: 'second__echo', arguments: { value: 'hello' } });
    assert.equal(JSON.parse(result.content[0].text).fixture, 'second');
    assert.deepEqual(JSON.parse(result.content[0].text).args, { value: 'hello' });
    const unavailable = await client.callTool({ name: 'rdc_node_call', arguments: {
      nodeId: 'missing', tool: 'echo', arguments: {}
    } });
    assert.equal(unavailable.isError, true);
  } finally {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  }
});
