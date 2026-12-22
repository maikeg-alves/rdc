import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'rdc-rea-integration-test', version: '0.1.0' }, { capabilities: {} });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.resolve('dist/index.js')],
  env: { ...process.env, DC_REMOTE_DEVICE: 'true' },
  stderr: 'pipe'
});
try {
  await client.connect(transport, { timeout: 20000 });
  const names = (await client.listTools(undefined, { timeout: 120000 })).tools.map(t => t.name);
  if (!names.includes('rea_status') || !names.includes('rea_mcp')) throw new Error('REA tools missing in RDC catalog');
  console.log('RDC_TOOLS', names.includes('rea_status'), names.includes('rea_mcp'));
  const status = await client.callTool({ name: 'rea_status', arguments: {} }, undefined, { timeout: 10000 });
  console.log('REA_STATUS', status.content?.[0]?.text?.slice(0, 250));
  const catalog = await client.callTool({
    name: 'rea_mcp', arguments: { tool: 'list_tools', arguments: { query: 'javascript', limit: 8 } }
  }, undefined, { timeout: 90000 });
  if (catalog.isError) throw new Error('REA catalog error: ' + catalog.content?.[0]?.text);
  const info = JSON.parse(catalog.content?.[0]?.text || '{}');
  console.log('REA_CATALOG', info.total, info.tools?.map(t => t.name).join(','));
  if (!info.tools?.length) throw new Error('No javascript-analysis tools reported');
  const detail = await client.callTool({
    name: 'rea_mcp', arguments: { tool: 'describe_tool', arguments: { name: info.tools[0].name } }
  }, undefined, { timeout: 30000 });
  if (detail.isError) throw new Error('REA tool description failed');
  const description = JSON.parse(detail.content?.[0]?.text || '{}');
  console.log('REA_DESCRIBE', description.name, !!description.inputSchema);
  console.log('INTEGRATION_OK');
} finally {
  await client.close();
}
