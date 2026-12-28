import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { loadRdcOperations } from '../dist/utils/rdc-operations.js';
import { createTestEnv } from './helpers/test-env.js';
import { runIfMain } from './helpers/run-if-main.js';

export async function runTests() {
    const skill = loadRdcOperations();
    const original = readFileSync(new URL('../skills/rdc-operations/SKILL.md', import.meta.url), 'utf8').trim();
    assert.ok(skill.includes(original));
    assert.ok(skill.includes('references/security.md'));
    assert.ok(skill.includes('assets/execution-checklist.md'));
    const env = createTestEnv();
    const client = new Client({ name: 'rdc-skill-test', version: '1.0.0' });
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: [fileURLToPath(new URL('../dist/index.js', import.meta.url)), '--no-onboarding'],
        env: env.env,
        stderr: 'pipe',
    });
    try {
        await client.connect(transport, { timeout: 30000 });
        const instructions = client.getInstructions();
        assert.ok(instructions?.includes(skill), 'initialize must deliver the complete skill');
        assert.ok(instructions.includes('BROWSER CONTINUITY POLICY'));
        assert.ok(instructions.includes('OUTBOUND ACTION CONFIRMATION POLICY'));
        console.log('RDC skill: packaged content and MCP initialization verified');
    } finally {
        await client.close();
        env.cleanup();
    }
}
runIfMain(import.meta.url, runTests);
