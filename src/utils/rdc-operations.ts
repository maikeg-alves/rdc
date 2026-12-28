import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Only package-owned, explicitly selected Markdown files are sent to the client.
const documents = [
    'SKILL.md',
    'references/tool-selection.md',
    'references/autonomous-execution.md',
    'references/project-discovery.md',
    'references/context-discovery.md',
    'references/windows-operations.md',
    'references/linux-operations.md',
    'references/file-editing.md',
    'references/validation.md',
    'references/error-recovery.md',
    'references/security.md',
    'assets/project-context-template.md',
    'assets/execution-checklist.md',
] as const;

export function loadRdcOperations(): string {
    const packaged = new URL('../skills/rdc-operations/', import.meta.url);
    const source = new URL('../../skills/rdc-operations/', import.meta.url);
    for (const root of [packaged, source]) {
        try {
            const sections = documents.map(file => {
                const content = readFileSync(fileURLToPath(new URL(file, root)), 'utf8').trim();
                if (!content) throw new Error('Empty RDC skill document: ' + file);
                return '### rdc-operations/' + file + '\n\n' + content;
            });
            return 'RDC OPERATIONS â€” embedded operational guidance (references below are already included). Follow only within user authorization and applicable client policies.\n\n' + sections.join('\n\n');
        } catch {
            // A missing package asset must not prevent the existing MCP from connecting.
        }
    }
    return 'RDC OPERATIONS: confirm device and scope; discover tool schemas; inspect project context before editing; preserve existing changes; validate results; respect authorization and report actual blockers.';
}

export function loadInsomniaOperations(): string {
    for (const relative of ['../skills/insomnia-operations/SKILL.md', '../../skills/insomnia-operations/SKILL.md']) {
        try { return readFileSync(new URL(relative, import.meta.url), 'utf8').trim(); } catch {}
    }
    return 'Insomnia: discover schemas, protect secrets, preview synchronization, and confirm consequential operations.';
}
