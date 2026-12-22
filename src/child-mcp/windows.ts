import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const prefix = 'windows_';
const statusPath = path.join(os.homedir(), '.rdc', 'windows-mcp-status.json');
let client: Client | undefined;
let transport: StdioClientTransport | undefined;
let connecting: Promise<Client> | undefined;
let toolsCount = 0;
let startedAt: string | undefined;
let lastActivity: string | undefined;

function status(state: string, error?: string) {
  try {
    fs.mkdirSync(path.dirname(statusPath), { recursive: true });
    fs.writeFileSync(statusPath, JSON.stringify({
      state, pid: transport?.pid ?? null, startedAt, lastActivity,
      toolsCount, error: error || null, updatedAt: new Date().toISOString()
    }));
  } catch { /* Status must not interrupt MCP calls. */ }
}

async function connect(): Promise<Client> {
  if (client) return client;
  if (connecting) return connecting;
  connecting = (async () => {
    const command = process.env.RDC_WINDOWS_MCP_COMMAND || path.join(os.homedir(), '.local', 'bin', 'windows-mcp.exe');
    const args = process.env.RDC_WINDOWS_MCP_ARGS
      ? JSON.parse(process.env.RDC_WINDOWS_MCP_ARGS) as string[]
      : ['serve'];
    status('starting');
    const next = new Client({ name: 'rdc-windows-bridge', version: '1.0.0' }, { capabilities: {} });
    const nextTransport = new StdioClientTransport({
      command, args, env: { ...process.env } as Record<string, string>,
      stderr: 'pipe'
    });
    nextTransport.onclose = () => {
      if (transport === nextTransport) {
        client = undefined; transport = undefined; toolsCount = 0;
        status('offline');
      }
    };
    nextTransport.onerror = (error) => {
      if (transport === nextTransport) {
        client = undefined; transport = undefined; toolsCount = 0;
      }
      status('error', String(error));
    };
    try {
      await next.connect(nextTransport);
      client = next; transport = nextTransport;
      startedAt = new Date().toISOString();
      lastActivity = startedAt;
      status('online');
      return next;
    } catch (error) {
      await nextTransport.close().catch(() => {});
      status('error', String(error));
      throw error;
    }
  })();
  try { return await connecting; } finally { connecting = undefined; }
}

export function isWindowsTool(name: string): boolean { return name.startsWith(prefix); }

export function getWindowsStatus() {
  let persisted: Record<string, unknown> | null = null;
  try {
    persisted = JSON.parse(fs.readFileSync(statusPath, 'utf8')) as Record<string, unknown>;
  } catch {
    // A missing status file means the child MCP has not reported yet.
  }
  return {
    enabled: process.platform === 'win32' && process.env.RDC_WINDOWS_MCP_ENABLED === '1',
    connected: Boolean(client),
    pid: transport?.pid ?? null,
    toolsCount,
    startedAt: startedAt ?? null,
    lastActivity: lastActivity ?? null,
    persisted,
  };
}

export async function listWindowsTools(): Promise<any[]> {
  if (process.platform !== 'win32' || process.env.RDC_WINDOWS_MCP_ENABLED !== '1') {
    status('disabled');
    return [];
  }
  try {
    const mcp = await connect();
    const result = await mcp.listTools();
    toolsCount = result.tools.length;
    lastActivity = new Date().toISOString();
    status('online');
    return result.tools.map(tool => ({
      ...tool, name: prefix + tool.name,
      title: tool.title ? 'Windows: ' + tool.title : undefined,
      description: `${tool.description || ''}\nRDC control guidance: USER_CONTROL with status.wait_seconds is temporary user ownership (even if wrapped as INVALID_ARGUMENT), not an offline MCP. Wait the indicated time plus a small margin and retry once; respect user input and pause/end controls.`
    }));
  } catch (error) {
    status('error', String(error));
    return [];
  }
}
export async function callWindowsTool(name: string, args?: Record<string, unknown>) {
  if (process.env.RDC_WINDOWS_MCP_ENABLED !== '1') {
    return { isError: true, content: [{ type: 'text' as const, text: 'Windows MCP disabled.' }] };
  }
  try {
    const mcp = await connect();
    const result = await mcp.callTool({ name: name.slice(prefix.length), arguments: args || {} });
    lastActivity = new Date().toISOString();
    status('online');
    return result;
  } catch (error) {
    status('error', String(error));
    return { isError: true, content: [{ type: 'text' as const, text: String(error) }] };
  }
}
