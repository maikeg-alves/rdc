import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const prefix = 'powershell_';
const sharedTools = new Set(['connect_remote_console', 'accept_remote_console', 'execute_remote_command', 'wait_for_remote_completion', 'disconnect_remote_console', 'cancel_remote_command']);
let client: Client | undefined;
let transport: StdioClientTransport | undefined;
let pending: Promise<Client> | undefined;
const proxy = path.join(os.homedir(), 'Documents', 'PowerShell', 'Modules', 'PowerShell.MCP', '1.16.0', 'bin', 'win-x64', 'PowerShell.MCP.Proxy.exe');

async function connect(): Promise<Client> {
  if (client) return client;
  if (pending) return pending;
  pending = (async () => {
    if (process.platform !== 'win32' || !fs.existsSync(proxy)) throw new Error('PowerShell.MCP proxy unavailable');
    const next = new Client({ name: 'rdc-powershell-bridge', version: '0.1.0' }, { capabilities: {} });
    const nextTransport = new StdioClientTransport({ command: proxy, args: [], stderr: 'pipe' });
    nextTransport.onclose = () => { if (transport === nextTransport) { client = undefined; transport = undefined; } };
    try {
      await next.connect(nextTransport);
      client = next; transport = nextTransport;
      return next;
    } catch (error) {
      await nextTransport.close().catch(() => {});
      throw error;
    }
  })();
  try { return await pending; } finally { pending = undefined; }
}

export function isPowerShellTool(name: string): boolean { return name.startsWith(prefix); }
export async function listPowerShellTools(): Promise<any[]> {
  if (process.platform !== 'win32' || !fs.existsSync(proxy)) return [];
  const result = await (await connect()).listTools();
  return result.tools.filter(tool => sharedTools.has(tool.name)).map(tool => ({
    ...tool,
    name: prefix + tool.name,
    description: (tool.description || '') + '\nUse only for an explicitly requested PowerShell.MCP session. Do not confuse with a new RDC process. Preserve the user console and obtain any required interactive pairing approval.'
  }));
}
export async function callPowerShellTool(name: string, args?: Record<string, unknown>) {
  const tool = name.startsWith(prefix) ? name.slice(prefix.length) : name;
  if (!sharedTools.has(tool)) return { isError: true, content: [{ type: 'text' as const, text: 'Tool not allowed for shared-session bridge' }] };
  const available = await listPowerShellTools();
  if (!available.some(item => item.name === prefix + tool)) {
    return { isError: true, content: [{ type: 'text' as const, text: 'Unknown PowerShell.MCP tool: ' + tool }] };
  }
  return (await connect()).callTool({ name: tool, arguments: args || {} });
}
