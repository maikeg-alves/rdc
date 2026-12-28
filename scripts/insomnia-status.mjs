import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

export function readInsomniaStatus(logDir, now = Date.now()) {
    try { createRequire(import.meta.url).resolve('mcp-insomnia'); }
    catch { return { state: 'SETUP' }; }
    try {
        const value = JSON.parse(fs.readFileSync(path.join(logDir, 'insomnia-status.json'), 'utf8'));
        const age = now - value.updatedAt;
        if (!Number.isFinite(age) || age < 0 || age > 8000) return { state: 'READY' };
        if (!['READY','STARTING','ONLINE','ERROR'].includes(value.state)) return { state: 'READY' };
        if (!Number.isInteger(value.pid) || value.pid <= 0) return { state: 'READY' };
        try { process.kill(value.pid, 0); } catch { return { state: 'READY' }; }
        return { state: value.state };
    } catch { return { state: 'READY' }; }
}
