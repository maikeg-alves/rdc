import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ToolListChangedNotificationSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { homedir, hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export type NodeConfig =
  | { id: string; label?: string; transport: 'local'; command?: string; args?: string[] }
  | { id: string; label?: string; transport: 'ssh'; host: string; remoteCommand: string; expectedHostname: string; identityFile?: string };

export function validateNodes(value: unknown): NodeConfig[] {
  if (!Array.isArray(value) || !value.length) throw new Error('Configure at least one node.');
  const ids = new Set<string>();
  for (const n of value) {
    if (!n || typeof n.id !== 'string' || !/^[a-zA-Z][a-zA-Z0-9-]{0,23}$/.test(n.id) || ids.has(n.id))
      throw new Error('Node IDs must be unique and contain 1–24 letters, digits or hyphens.');
    ids.add(n.id);
    if (n.label !== undefined && typeof n.label !== 'string') throw new Error('Invalid node label.');
    if (n.transport === 'ssh') {
      if (typeof n.host !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(n.host) ||
          typeof n.remoteCommand !== 'string' || !n.remoteCommand.trim() ||
          typeof n.expectedHostname !== 'string' || !n.expectedHostname.trim() ||
          (n.identityFile !== undefined && (typeof n.identityFile !== 'string' || !n.identityFile.trim())))
        throw new Error('SSH nodes require a host alias, expectedHostname and a fixed remoteCommand.');
    } else if (n.transport === 'local') {
      if ((n.command !== undefined && (typeof n.command !== 'string' || !n.command)) ||
          (n.args !== undefined && (!Array.isArray(n.args) || n.args.some((a: unknown) => typeof a !== 'string'))))
        throw new Error('Invalid local command or arguments.');
    } else throw new Error('Unsupported node transport.');
  }
  return value as NodeConfig[];
}

export async function loadNodes(): Promise<NodeConfig[]> {
  const configured = process.env.RDC_NODES_CONFIG;
  if (!configured) return [{ id: 'local', label: hostname(), transport: 'local' }];
  const raw = JSON.parse(await readFile(resolve(configured), 'utf8'));
  return validateNodes(raw.nodes);
}

export class NodeConnection {
  private client?: Client;
  private pending?: Promise<void>;
  private tools: Tool[] = [];
  private lastChecked: string | null = null;
  private lastOnline: string | null = null;
  private error: string | null = null;
  private online = false;
  private toolsStale = true;
  private hostname: string | null = null;
  private active = 0;
  private stopped = false;
  constructor(readonly config: NodeConfig) {}

  status() {
    return { id: this.config.id, label: this.config.label ?? this.config.id,
      transport: this.config.transport, state: this.online ? 'online' : this.pending ? 'connecting' : 'offline',
      hostname: this.hostname, lastChecked: this.lastChecked, lastOnline: this.lastOnline, error: this.error };
  }
  list() { return this.online ? this.tools : []; }

  async check(): Promise<void> {
    if (this.stopped || this.active) return;
    if (this.online && !this.toolsStale && this.lastChecked && Date.now() - Date.parse(this.lastChecked) < 10000) return;
    if (this.pending) return this.pending;
    this.pending = this.checkInternal().finally(() => { this.pending = undefined; });
    return this.pending;
  }
  private async checkInternal() {
    let phase = 'connect';
    try {
      if (!this.client) {
        const n = this.config;
        const localEntry = fileURLToPath(new URL('./index.js', import.meta.url));
        const transport = n.transport === 'ssh'
          ? new StdioClientTransport({ command: 'ssh', args: ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2', ...(n.identityFile ? ['-o', 'IdentitiesOnly=yes', '-i', n.identityFile] : []), n.host, n.remoteCommand], stderr: 'pipe' })
          : new StdioClientTransport({ command: n.command ?? process.execPath, args: n.args ?? [localEntry, '--no-onboarding'], stderr: 'pipe', env: { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), RDC_COORDINATED_CHILD: '1' } });
        (transport.stderr as NodeJS.ReadableStream | null)?.resume();
        const client = new Client({ name: 'rdc-node-coordinator', version: '1.0.0' }, { capabilities: {} });
        this.client = client;
        this.toolsStale = true;
        client.setNotificationHandler(ToolListChangedNotificationSchema, () => { this.toolsStale = true; });
        client.onclose = () => {
          if (this.client === client) {
            this.client = undefined;
            this.online = false;
            this.error = 'MCP transport closed';
          }
        };
        await client.connect(transport, { timeout: 60000 });
      }
      const client = this.client;
      if (!client) throw new Error('MCP transport closed');
      phase = 'ping';
      await client.ping({ timeout: 15000 });
      if (this.toolsStale) {
        phase = 'list tools';
        const tools: Tool[] = [];
        let cursor: string | undefined;
        const seen = new Set<string>();
        do {
          const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: 30000 });
          tools.push(...page.tools);
          cursor = page.nextCursor;
          if (cursor && seen.has(cursor)) throw new Error('Repeated tools cursor');
          if (cursor) seen.add(cursor);
        } while (cursor);
        if (this.stopped || this.client !== client) throw new Error('MCP transport closed');
        if (tools.some(t => t.name === 'rdc_machine_identity')) {
          phase = 'verify identity';
          const identity = await client.callTool({ name: 'rdc_machine_identity', arguments: {} }, undefined, { timeout: 15000 });
          const content = Array.isArray(identity.content) ? identity.content.find((c: any) => c.type === 'text') as any : undefined;
          if (identity.isError || !content?.text) throw new Error('Invalid machine identity response');
          const data = JSON.parse(content.text);
          if (typeof data.hostname !== 'string' || !data.hostname) throw new Error('Missing hostname');
          if (this.config.transport === 'ssh' && data.hostname.toLowerCase() !== this.config.expectedHostname.toLowerCase())
            throw new Error('Hostname mismatch: expected ' + this.config.expectedHostname + ', received ' + data.hostname);
          this.hostname = data.hostname;
        } else if (this.config.transport === 'ssh') {
          throw new Error('Remote RDC does not support rdc_machine_identity; rebuild it first');
        }
        this.tools = tools;
        this.toolsStale = false;
      }
      if (this.stopped || this.client !== client) throw new Error('MCP transport closed');
      this.online = true;
      this.lastOnline = new Date().toISOString();
      this.error = null;
    } catch (e) {
      this.online = false;
      this.error = phase + ': ' + (e instanceof Error ? e.message : String(e));
      const client = this.client;
      this.client = undefined;
      await client?.close().catch(() => {});
    } finally {
      this.lastChecked = new Date().toISOString();
    }
  }
  async call(name: string, args: Record<string, unknown>) {
    await this.check();
    const client = this.client;
    if (!this.online || !client) throw new Error('Node ' + this.config.id + ' is offline: ' + (this.error ?? 'unknown'));
    if (!this.tools.some(t => t.name === name)) throw new Error('Unknown tool on node: ' + name);
    this.active++;
    try {
      // Never retry a tool call automatically. A timeout may follow a successful write.
      return await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
    } finally { this.active--; }
  }
  async close() {
    this.stopped = true;
    await this.pending?.catch(() => {});
    const client = this.client;
    this.client = undefined;
    this.online = false;
    await client?.close().catch(() => {});
  }
}
