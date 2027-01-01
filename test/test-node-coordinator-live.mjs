import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const env = { ...process.env };
delete env.RDC_NODES_CONFIG;
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL('../dist/node-coordinator.js', import.meta.url))],
  env, stderr: 'pipe'
});
transport.stderr?.resume();
const client = new Client({ name: 'live-smoke', version: '1' }, { capabilities: {} });
try {
  await client.connect(transport);
  const deadline = Date.now() + 120000;
  let states;
  do {
    const result = await client.callTool({ name: 'rdc_nodes_status', arguments: {} });
    states = JSON.parse(result.content[0].text);
    if (states[0].state === 'online' || states[0].state === 'offline') break;
    await new Promise(resolve => setTimeout(resolve, 1000));
  } while (Date.now() < deadline);
  assert.equal(states[0].state, 'online', JSON.stringify(states));
  assert.ok(states[0].hostname);
  const tools = await client.listTools();
  assert.ok(tools.tools.some(t => t.name === 'local__list_directory'));
  const listing = await client.callTool({ name: 'local__list_directory', arguments: { path: process.cwd(), depth: 1 } });
  assert.notEqual(listing.isError, true);
  console.log('RDC local online e listagem encaminhada com sucesso.');
} finally { await client.close(); }
