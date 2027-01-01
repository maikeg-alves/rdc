import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { loadNodes, NodeConnection } from './node-coordinator-core.js';

const metaTools: Tool[] = [
  { name: 'rdc_nodes_status', description: 'Check configured RDC nodes and report their online/offline status.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'rdc_node_tools', description: 'List the available MCP tools for a selected RDC node.',
    inputSchema: { type: 'object', properties: { nodeId: { type: 'string' } }, required: ['nodeId'], additionalProperties: false } },
  { name: 'rdc_node_call', description: 'Call a tool on an explicitly selected RDC node. Discover its schema with rdc_node_tools first.',
    inputSchema: { type: 'object', properties: {
      nodeId: { type: 'string' }, tool: { type: 'string' }, arguments: { type: 'object', additionalProperties: true }
    }, required: ['nodeId', 'tool', 'arguments'], additionalProperties: false } }
];
const nodes = (await loadNodes()).map(config => new NodeConnection(config));
const server = new Server({ name: 'rdc-node-coordinator', version: '1.0.0' }, {
  capabilities: { tools: { listChanged: true } },
  instructions: 'Select the intended node for every operation. Use rdc_nodes_status to check connectivity. Tool names prefixed with a node ID route directly to that node.'
});
const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });
const failure = (error: unknown) => ({ ...json({ error: error instanceof Error ? error.message : String(error) }), isError: true });
const findNode = (id: unknown) => {
  const node = nodes.find(n => n.config.id === id);
  if (!node) throw new Error('Unknown node ID');
  return node;
};
let initialized = false;
let signature = '';
let refreshPromise: Promise<void> | undefined;
function refresh() {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      await Promise.all(nodes.map(n => n.check()));
      const next = JSON.stringify(nodes.map(n => [n.config.id, n.list().map(t => t.name)]));
      if (next !== signature) {
        signature = next;
        if (initialized) await server.notification({ method: 'notifications/tools/list_changed' }).catch(() => {});
      }
    })().finally(() => { refreshPromise = undefined; });
  }
  return refreshPromise;
}
async function refreshBriefly() {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([refresh(), new Promise<void>(resolve => { timer = setTimeout(resolve, 8000); })]);
  } finally { if (timer) clearTimeout(timer); }
}
function routes() {
  const result = new Map<string, { node: NodeConnection; tool: Tool }>();
  for (const node of nodes) for (const tool of node.list()) {
    const name = node.config.id + '__' + tool.name;
    if (name.length <= 128 && !result.has(name)) result.set(name, { node, tool });
  }
  return result;
}
server.oninitialized = () => { initialized = true; };
server.setRequestHandler(ListToolsRequestSchema, async () => {
  await refreshBriefly();
  return { tools: [...metaTools, ...Array.from(routes(), ([name, { node, tool }]) => ({
    ...tool, name, description: '[' + node.config.id + '] ' + (tool.description ?? tool.name)
  }))] };
});
server.setRequestHandler(CallToolRequestSchema, async request => {
  try {
    const { name, arguments: args = {} } = request.params;
    if (name === 'rdc_nodes_status') {
      await refreshBriefly();
      return json(nodes.map(n => n.status()));
    }
    if (name === 'rdc_node_tools') {
      const node = findNode(args.nodeId);
      await node.check();
      return json({ ...node.status(), tools: node.list() });
    }
    if (name === 'rdc_node_call') {
      const node = findNode(args.nodeId);
      if (typeof args.tool !== 'string' || !args.arguments || typeof args.arguments !== 'object' || Array.isArray(args.arguments))
        throw new Error('tool and arguments are required');
      return await node.call(args.tool, args.arguments as Record<string, unknown>);
    }
    const route = routes().get(name);
    if (!route) throw new Error('Unknown tool. Refresh node status and tool list.');
    return await route.node.call(route.tool.name, args);
  } catch (error) { return failure(error); }
});
await server.connect(new StdioServerTransport());
void refresh();
const timer = setInterval(() => { void refresh(); }, 30000);
timer.unref();
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  clearInterval(timer);
  await Promise.all(nodes.map(n => n.close()));
  await server.close().catch(() => {});
}
server.onclose = () => { void shutdown(); };
process.once('SIGTERM', () => { void shutdown(); });
process.once('SIGINT', () => { void shutdown(); });
