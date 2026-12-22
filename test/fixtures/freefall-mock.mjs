import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const server = new Server({ name: 'freefall-mock', version: '1.0.0' }, { capabilities: { tools: {} } });
let calls = 0;
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{ name: 'freefall_echo', description: 'Test only', inputSchema: { type: 'object' } }]
}));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => ({
  content: [{ type: 'text', text: JSON.stringify({ calls: ++calls, arguments: params.arguments }) }]
}));
await server.connect(new StdioServerTransport());
