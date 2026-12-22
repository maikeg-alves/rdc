import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const statusPath = path.join(os.homedir(), '.rdc', 'freefall-status.json');
const managedCommand = path.join(os.homedir(), '.rdc', 'freefall', '.venv', 'Scripts', 'freefall.exe');

let client: Client | undefined;
let transport: StdioClientTransport | undefined;
let connecting: Promise<Client> | undefined;
let toolsCount = 0;
let startedAt: string | undefined;
let lastActivity: string | undefined;
let lastError: string | undefined;

function resolveCommand(): string | undefined {
    const configured = process.env.RDC_FREEFALL_COMMAND?.trim();
    if (configured) return configured;
    if (fs.existsSync(managedCommand)) return managedCommand;
    if (process.env.RDC_FREEFALL_ENABLED === '1') return 'freefall';
    return undefined;
}

function resolveArgs(): string[] {
    if (!process.env.RDC_FREEFALL_ARGS) return ['mcp'];
    try {
        const parsed = JSON.parse(process.env.RDC_FREEFALL_ARGS);
        return Array.isArray(parsed) && parsed.every((value) => typeof value === 'string')
            ? parsed
            : ['mcp'];
    } catch {
        return ['mcp'];
    }
}

function persistStatus(state: string, error?: string) {
    lastError = error;
    try {
        fs.mkdirSync(path.dirname(statusPath), { recursive: true });
        fs.writeFileSync(statusPath, JSON.stringify({
            state,
            command: resolveCommand() ?? null,
            pid: transport?.pid ?? null,
            startedAt: startedAt ?? null,
            lastActivity: lastActivity ?? null,
            toolsCount,
            error: error ?? null,
            updatedAt: new Date().toISOString(),
        }, null, 2));
    } catch {
        // Status must never interrupt MCP calls.
    }
}

async function connect(): Promise<Client> {
    if (client) return client;
    if (connecting) return connecting;

    connecting = (async () => {
        const command = resolveCommand();
        if (!command) {
            const message = 'Freefall runtime is not installed. Run scripts/setup-freefall.ps1 or set RDC_FREEFALL_COMMAND.';
            persistStatus('not_installed', message);
            throw new Error(message);
        }

        persistStatus('starting');
        const next = new Client({ name: 'rdc-freefall-bridge', version: '1.0.0' }, { capabilities: {} });
        const nextTransport = new StdioClientTransport({
            command,
            args: resolveArgs(),
            env: { ...process.env } as Record<string, string>,
            stderr: 'pipe',
        });

        const invalidate = (state: string, error?: string) => {
            if (transport === nextTransport) {
                client = undefined;
                transport = undefined;
                toolsCount = 0;
            }
            persistStatus(state, error);
        };

        nextTransport.onclose = () => invalidate('offline');
        nextTransport.onerror = (error) => invalidate('error', String(error));

        try {
            await next.connect(nextTransport);
            client = next;
            transport = nextTransport;
            startedAt = new Date().toISOString();
            lastActivity = startedAt;
            persistStatus('online');
            return next;
        } catch (error) {
            await nextTransport.close().catch(() => {});
            persistStatus('error', String(error));
            throw error;
        }
    })();

    try {
        return await connecting;
    } finally {
        connecting = undefined;
    }
}

export function isFreefallTool(name: string): boolean {
    return name.startsWith('freefall_');
}

export function getFreefallStatus() {
    const command = resolveCommand();
    let persisted: Record<string, unknown> | null = null;
    try {
        persisted = JSON.parse(fs.readFileSync(statusPath, 'utf8')) as Record<string, unknown>;
    } catch {
        // A missing status file simply means the bridge has not started yet.
    }

    return {
        installed: Boolean(command),
        enabled: process.env.RDC_FREEFALL_ENABLED !== '0',
        directToolsExposed: process.env.RDC_FREEFALL_EXPOSE_DIRECT === '1',
        command: command ?? null,
        managedRuntime: fs.existsSync(managedCommand),
        connected: Boolean(client),
        toolsCount,
        startedAt: startedAt ?? null,
        lastActivity: lastActivity ?? null,
        lastError: lastError ?? null,
        persisted,
    };
}

export async function listFreefallTools(): Promise<any[]> {
    if (process.env.RDC_FREEFALL_ENABLED === '0') {
        persistStatus('disabled');
        return [];
    }
    if (!resolveCommand()) {
        persistStatus('not_installed');
        return [];
    }

    try {
        const mcp = await connect();
        const result = await mcp.listTools();
        toolsCount = result.tools.length;
        lastActivity = new Date().toISOString();
        persistStatus('online');
        return result.tools.map((tool) => ({
            ...tool,
            title: tool.title ? `Freefall: ${tool.title}` : undefined,
            description: `${tool.description || ''}\nRDC backend: Freefall. Preserve user takeover and Freefall safety/consent rules. Prefer background or guide when possible; drive requires explicit Freefall consent.`,
        }));
    } catch (error) {
        persistStatus('error', String(error));
        return [];
    }
}

export async function callFreefallTool(name: string, args?: Record<string, unknown>) {
    if (process.env.RDC_FREEFALL_ENABLED === '0') {
        return { isError: true, content: [{ type: 'text' as const, text: 'Freefall integration is disabled.' }] };
    }

    try {
        const mcp = await connect();
        const result = await mcp.callTool({ name, arguments: args || {} });
        lastActivity = new Date().toISOString();
        persistStatus('online');
        return result;
    } catch (error) {
        persistStatus('error', String(error));
        return { isError: true, content: [{ type: 'text' as const, text: String(error) }] };
    }
}
