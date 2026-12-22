import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const statusPath = path.join(os.homedir(), '.rdc', 'freefall-status.json');
const managedCommand = path.join(os.homedir(), '.rdc', 'freefall', '.venv', 'Scripts', 'freefall.exe');
const interactiveRoot = path.join(os.homedir(), '.rdc', 'freefall-interactive');
const interactiveStatusPath = path.join(interactiveRoot, 'status.json');
const INTERACTIVE_STALE_MS = 4_000;

type InteractiveBridgeStatus = {
    state?: string;
    sessionId?: string;
    bridgePid?: number | null;
    freefallPid?: number | null;
    toolsCount?: number;
    toolsPath?: string;
    requestsPath?: string;
    responsesDir?: string;
    lastError?: string | null;
    updatedAt?: string;
};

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

function readInteractiveStatus(): InteractiveBridgeStatus | null {
    try {
        return JSON.parse(fs.readFileSync(interactiveStatusPath, 'utf8')) as InteractiveBridgeStatus;
    } catch {
        return null;
    }
}

function pathInsideInteractiveRoot(candidate: string | undefined): candidate is string {
    if (!candidate) return false;
    const root = path.resolve(interactiveRoot) + path.sep;
    const target = path.resolve(candidate);
    return target.startsWith(root);
}

function liveInteractiveBridge(): InteractiveBridgeStatus | null {
    const status = readInteractiveStatus();
    if (!status || status.state !== 'online' || !status.sessionId || !status.updatedAt) return null;
    const updatedAt = Date.parse(status.updatedAt);
    if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > INTERACTIVE_STALE_MS) return null;
    if (
        !pathInsideInteractiveRoot(status.toolsPath) ||
        !pathInsideInteractiveRoot(status.requestsPath) ||
        !pathInsideInteractiveRoot(status.responsesDir)
    ) return null;
    return status;
}

function decorateFreefallTools(tools: any[]): any[] {
    return tools.map((tool) => ({
        ...tool,
        title: tool.title ? `Freefall: ${tool.title}` : undefined,
        description: `${tool.description || ''}\nRDC backend: Freefall. Preserve user takeover and Freefall safety/consent rules. Prefer background or guide when possible; drive requires explicit Freefall consent.`,
    }));
}

async function callInteractiveTool(
    status: InteractiveBridgeStatus,
    name: string,
    args?: Record<string, unknown>,
): Promise<any> {
    const sessionId = status.sessionId!;
    const requestsPath = status.requestsPath!;
    const responsesDir = status.responsesDir!;
    const id = `rpc_${randomUUID().replace(/-/g, '')}`;
    const responsePath = path.join(responsesDir, `${id}.json`);

    const configured = Number(process.env.RDC_FREEFALL_INTERACTIVE_TIMEOUT_MS || 30_000);
    const timeoutMs = Number.isFinite(configured)
        ? Math.min(120_000, Math.max(5_000, configured))
        : 30_000;
    const deadline = Date.now() + timeoutMs;

    fs.appendFileSync(requestsPath, JSON.stringify({
        id,
        sessionId,
        tool: name,
        arguments: args || {},
        createdAt: new Date().toISOString(),
        deadline,
    }) + '\n', 'utf8');

    while (Date.now() < deadline) {
        try {
            const response = JSON.parse(fs.readFileSync(responsePath, 'utf8')) as {
                ok?: boolean;
                sessionId?: string;
                result?: unknown;
                error?: string;
            };
            if (response.sessionId !== sessionId) {
                throw new Error('Freefall interactive RPC session changed.');
            }
            if (response.ok) return response.result;
            return {
                isError: true,
                content: [{ type: 'text' as const, text: response.error || 'Freefall interactive RPC failed.' }],
            };
        } catch (error) {
            const code = (error as NodeJS.ErrnoException)?.code;
            if (code !== 'ENOENT' && !(error instanceof SyntaxError)) {
                throw error;
            }
        }

        const live = liveInteractiveBridge();
        if (!live || live.sessionId !== sessionId) {
            return {
                isError: true,
                content: [{ type: 'text' as const, text: 'Freefall interactive bridge disconnected during the request.' }],
            };
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }

    return {
        isError: true,
        content: [{ type: 'text' as const, text: `Freefall interactive RPC timed out after ${timeoutMs}ms.` }],
    };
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
    const interactive = readInteractiveStatus();
    const liveInteractive = liveInteractiveBridge();
    let persisted: Record<string, unknown> | null = null;
    try {
        persisted = JSON.parse(fs.readFileSync(statusPath, 'utf8')) as Record<string, unknown>;
    } catch {
        // A missing status file simply means the service-side bridge has not started yet.
    }

    return {
        installed: Boolean(command),
        enabled: process.env.RDC_FREEFALL_ENABLED !== '0',
        directToolsExposed: process.env.RDC_FREEFALL_EXPOSE_DIRECT === '1',
        command: command ?? null,
        managedRuntime: fs.existsSync(managedCommand),
        connected: Boolean(client) || Boolean(liveInteractive),
        transport: liveInteractive ? 'interactive-rpc' : client ? 'stdio-service' : null,
        toolsCount: liveInteractive?.toolsCount ?? toolsCount,
        startedAt: startedAt ?? null,
        lastActivity: lastActivity ?? null,
        lastError: lastError ?? interactive?.lastError ?? null,
        interactive: interactive ? {
            state: interactive.state ?? null,
            live: Boolean(liveInteractive),
            sessionId: interactive.sessionId ?? null,
            bridgePid: interactive.bridgePid ?? null,
            freefallPid: interactive.freefallPid ?? null,
            toolsCount: interactive.toolsCount ?? 0,
            updatedAt: interactive.updatedAt ?? null,
            lastError: interactive.lastError ?? null,
        } : null,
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

    const interactive = liveInteractiveBridge();
    if (interactive) {
        try {
            const tools = JSON.parse(fs.readFileSync(interactive.toolsPath!, 'utf8')) as any[];
            toolsCount = tools.length;
            lastActivity = new Date().toISOString();
            return decorateFreefallTools(tools);
        } catch (error) {
            lastError = String(error);
        }
    }

    if (process.platform === 'win32' && process.env.RDC_FREEFALL_ALLOW_SERVICE_FALLBACK !== '1') {
        persistStatus(
            'waiting_interactive',
            'Freefall is installed but the interactive RDC terminal bridge is not online. Restart the RDC terminal to activate it.'
        );
        return [];
    }

    try {
        const mcp = await connect();
        const result = await mcp.listTools();
        toolsCount = result.tools.length;
        lastActivity = new Date().toISOString();
        persistStatus('online');
        return decorateFreefallTools(result.tools);
    } catch (error) {
        persistStatus('error', String(error));
        return [];
    }
}

export async function callFreefallTool(name: string, args?: Record<string, unknown>) {
    if (process.env.RDC_FREEFALL_ENABLED === '0') {
        return { isError: true, content: [{ type: 'text' as const, text: 'Freefall integration is disabled.' }] };
    }

    const interactive = liveInteractiveBridge();
    if (interactive) {
        try {
            const result = await callInteractiveTool(interactive, name, args);
            lastActivity = new Date().toISOString();
            return result;
        } catch (error) {
            lastError = String(error);
            return { isError: true, content: [{ type: 'text' as const, text: String(error) }] };
        }
    }

    if (process.platform === 'win32' && process.env.RDC_FREEFALL_ALLOW_SERVICE_FALLBACK !== '1') {
        return {
            isError: true,
            content: [{
                type: 'text' as const,
                text: 'Freefall interactive bridge is offline. Restart the RDC terminal to activate interactive desktop access; Windows MCP remains available as fallback.',
            }],
        };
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
