import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const require = createRequire(import.meta.url);
let client: Client | undefined;
let connecting: Promise<Client> | undefined;
const statusFile = path.join(process.env.RDC_LOG_DIR || path.join(os.homedir(), '.rdc', 'logs'), 'insomnia-status.json');
let heartbeat: ReturnType<typeof setInterval> | undefined;
function publishState(state: 'READY' | 'STARTING' | 'ONLINE' | 'ERROR') {
    const temporary = statusFile + '.' + process.pid + '.tmp';
    try {
        fs.mkdirSync(path.dirname(statusFile), { recursive: true });
        fs.writeFileSync(temporary, JSON.stringify({ state, pid: process.pid, updatedAt: Date.now() }));
        fs.renameSync(temporary, statusFile);
    } catch { try { fs.unlinkSync(temporary); } catch {} }
}
function stopHeartbeat() { if (heartbeat) clearInterval(heartbeat); heartbeat = undefined; }
function monitorConnection() {
    stopHeartbeat();
    publishState('ONLINE');
    heartbeat = setInterval(() => { if (client) publishState('ONLINE'); }, 2000);
    heartbeat.unref();
}
const secretKey = /authorization|password|passwd|secret|token|cookie|api[-_]?key|credential/i;
function redact(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(redact);
    if (value && typeof value === 'object') {
        const obj = value as Record<string, unknown>;
        return Object.fromEntries(Object.entries(obj).map(([key, val]) => [
            key, secretKey.test(key) || (key === 'value' && typeof obj.name === 'string' && secretKey.test(obj.name))
                ? '[REDACTED]' : redact(val)
        ]));
    }
    return typeof value === 'string' ? value.replace(/(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]+/gi, '$1 [REDACTED]') : value;
}
function entry() { return require.resolve('mcp-insomnia'); }
function status() {
    let installed = false;
    try { installed = !!entry(); } catch {}
    return { installed, connected: !!client, version: '0.8.3' };
}
async function connect(): Promise<Client> {
    if (client) return client;
    if (connecting) return connecting;
    publishState('STARTING');
    connecting = (async () => {
        const candidate = new Client({ name: 'rdc-insomnia', version: '1.0.0' });
        const env = Object.fromEntries(Object.entries(process.env).filter(([key,val]) =>
            typeof val === 'string' && /^(PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|WINDIR|TEMP|TMP|INSOMNIA_DATA_DIR)$/i.test(key))) as Record<string,string>;
        const transport = new StdioClientTransport({ command: process.execPath, args: [entry()], env, stderr: 'pipe' });
        // Drain child stderr without recording potentially sensitive content.
        transport.stderr?.on('data', () => {});
        candidate.onclose = () => { if (client === candidate) { client = undefined; stopHeartbeat(); publishState('READY'); } };
        try { await candidate.connect(transport, { timeout: 15000 }); client = candidate; monitorConnection(); return candidate; }
        catch (error) { await transport.close().catch(() => {}); throw error; }
    })();
    try { return await connecting; } catch (error) { publishState('ERROR'); throw error; } finally { connecting = undefined; }
}
const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });
const failure = (message: string) => ({ ...json({ error: message }), isError: true });
let queue: Promise<unknown> = Promise.resolve();
export function callInsomnia(input: Record<string, unknown>) {
    const job = queue.then(() => dispatch(input));
    queue = job.catch(() => {});
    return job;
}
async function dispatch(input: Record<string, unknown>) {
    const name = typeof input.tool === 'string' ? input.tool.trim() : '';
    const args = input.arguments && typeof input.arguments === 'object' && !Array.isArray(input.arguments)
        ? { ...input.arguments as Record<string, unknown> } : {};
    if (name === 'status') return json(status());
    if (!name) return failure('Specify tool=status, list_tools, or a discovered tool.');
    try {
        const c = await connect();
        const tools = (await c.listTools(undefined, { timeout: 10000 })).tools;
        if (name === 'list_tools') return json(tools);
        if (!tools.some(t => t.name === name)) return failure('Unknown Insomnia tool. Use list_tools.');
        if (name === 'sync_to_insomnia') {
            if (args.dryRun !== true && input.confirmed !== true) return failure('Preview first; explicit user approval required for synchronization.');
            if (args.dryRun !== true) args.backup = true;
        }
        if (['delete_request','sync_all_from_insomnia','execute_request','execute_insomnia_request'].includes(name) && input.confirmed !== true)
            return failure('Explicit user approval required for this operation.');
        if (name === 'execute_request' || name === 'execute_insomnia_request') {
            const bounded = (v: unknown, fallback: number, max: number) => typeof v === 'number' && Number.isFinite(v) ? Math.max(1, Math.min(max, Math.floor(v))) : fallback;
            args.timeoutMs = bounded(args.timeoutMs, 15000, 30000);
            args.maxResponseBytes = bounded(args.maxResponseBytes, 16384, 65536);
        }
        const result = await c.callTool({ name, arguments: args }, undefined, { timeout: 45000 });
        const content = Array.isArray(result.content) ? result.content : [];
        const sanitized = content.map(item => {
            if (item.type !== 'text' || typeof item.text !== 'string') return { type: 'text' as const, text: '[Non-text output omitted]' };
            let output: string;
            try { output = JSON.stringify(redact(JSON.parse(item.text))); }
            catch { output = String(redact(item.text)); }
            return { type: 'text' as const, text: output.length > 65536 ? output.slice(0,65536) + '\n[truncated]' : output };
        });
        return { content: sanitized, isError: result.isError === true };
    } catch { return failure('Insomnia operation failed or timed out. Inspect current state before retrying; execution outcome may be unknown.'); }
}
export async function closeInsomnia() { const current = client; client = undefined; stopHeartbeat(); publishState('READY'); await current?.close(); }
