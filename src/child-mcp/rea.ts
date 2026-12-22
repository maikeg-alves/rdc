import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Isolated REA installation: never changes the Node runtime used by RDC.
const base = path.join(os.homedir(), '.rdc');
const nodeExe = process.env.RDC_REA_NODE || path.join(base, 'runtimes', 'node-v24.22.1-win-x64', 'node.exe');
const entry = process.env.RDC_REA_ENTRY || path.join(base, 'rea', 'node_modules', 'rea-agents', 'scripts', 'rea.mjs');
let client: Client | undefined;
let transport: StdioClientTransport | undefined;
let connecting: Promise<Client> | undefined;
let lastError: string | null = null;

function installed(): boolean {
  return process.platform === 'win32' && fs.existsSync(nodeExe) && fs.existsSync(entry);
}
export function getReaStatus() {
  return {
    installed: installed(),
    connected: !!client,
    nodePath: nodeExe,
    entryPath: entry,
    lastError,
    note: 'REA works only on authorized analysis targets. Native providers may require separate installation.'
  };
}
async function connect(): Promise<Client> {
  if (client) return client;
  if (connecting) return connecting;
  connecting = (async () => {
    if (!installed()) throw new Error('REA is not installed or its isolated Node.js runtime is missing');
    const candidate = new Client({ name: 'rdc-rea-bridge', version: '1.0.0' }, { capabilities: {} });
    const nextTransport = new StdioClientTransport({
      command: nodeExe, args: [entry, 'mcp'], stderr: 'pipe',
      env: { ...process.env, PATH: path.dirname(nodeExe) + path.delimiter + (process.env.PATH || '') } as Record<string, string>
    });
    try {
      await candidate.connect(nextTransport, { timeout: 20000 });
      client = candidate; transport = nextTransport; lastError = null;
      candidate.onclose = () => {
        if (client === candidate) { client = undefined; transport = undefined; }
      };
      return candidate;
    } catch (error) {
      lastError = String(error);
      await nextTransport.close().catch(() => {});
      throw error;
    }
  })();
  try { return await connecting; } finally { connecting = undefined; }
}
export async function listReaTools() {
  const result = await (await connect()).listTools(undefined, { timeout: 12000 });
  return result.tools.map(tool => ({
    name: tool.name,
    description: tool.description || '',
    inputSchema: tool.inputSchema
  }));
}
export async function callReaTool(name: string, args: Record<string, unknown> = {}) {
  if (!name.trim()) throw new Error('REA tool name is required');
  const response = await (await connect()).callTool(
    { name, arguments: args }, undefined, { timeout: 60000 }
  );
  return response;
}
