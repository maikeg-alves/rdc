import { callFreefallTool, getFreefallStatus, listFreefallTools } from '../../child-mcp/freefall.js';
import { callWindowsTool, getWindowsStatus, listWindowsTools } from '../../child-mcp/windows.js';

type DesktopBackend = 'auto' | 'freefall' | 'windows';

function resultText(value: unknown, extra?: Record<string, unknown>) {
    return {
        content: [{ type: 'text' as const, text: JSON.stringify(value) }],
        structuredContent: extra ?? (typeof value === 'object' && value !== null ? value as Record<string, unknown> : { value }),
    };
}

function errorText(message: string) {
    return {
        isError: true,
        content: [{ type: 'text' as const, text: message }],
        structuredContent: { ok: false, error: message },
    };
}

async function freefallReady(): Promise<boolean> {
    return (await listFreefallTools()).length > 0;
}

async function windowsReady(): Promise<boolean> {
    return (await listWindowsTools()).length > 0;
}

// Serialize mutating hybrid RPC submissions without blocking status or stop.
let activeMutation: string | null = null;

export async function desktopControl(args: Record<string, unknown>) {
    const action = typeof args.action === 'string' ? args.action.trim() : '';
    if (!['task', 'act', 'set_mode'].includes(action)) {
        return dispatchDesktopControl(args);
    }
    if (activeMutation !== null) {
        return errorText(`Desktop mutation already in progress: ${activeMutation}. Inspect task state before retrying.`);
    }
    activeMutation = action;
    try {
        return await dispatchDesktopControl(args);
    } finally {
        activeMutation = null;
    }
}

async function dispatchDesktopControl(args: Record<string, unknown>) {
    const action = typeof args.action === 'string' ? args.action.trim() : '';
    const backend = (typeof args.backend === 'string' ? args.backend : 'auto') as DesktopBackend;

    if (action === 'status') {
        const [freefallTools, windowsTools] = await Promise.all([
            listFreefallTools(),
            listWindowsTools(),
        ]);
        return resultText({
            selected: 'auto',
            activeMutation,
            freefall: { ...getFreefallStatus(), availableTools: freefallTools.map((tool) => tool.name) },
            windows: { ...getWindowsStatus(), availableTools: windowsTools.map((tool) => tool.name) },
            policy: {
                highLevelTasks: freefallTools.length ? 'freefall' : 'unavailable',
                deterministicUi: windowsTools.length ? 'windows' : 'unavailable',
                observeFallback: freefallTools.length ? 'freefall' : windowsTools.length ? 'windows' : 'unavailable',
            },
        });
    }

    if (!action) return errorText('desktop_control requires an action.');

    const useFreefall = backend !== 'windows' && await freefallReady();
    if (backend === 'freefall' && !useFreefall) {
        return errorText('Freefall backend is unavailable. Run freefall_bridge status for diagnostics.');
    }

    if (useFreefall) {
        switch (action) {
            case 'observe': {
                const observed = await callFreefallTool('freefall_observe', {});
                if (!('isError' in observed && observed.isError) || backend === 'freefall') {
                    return observed;
                }
                if (await windowsReady()) {
                    const options = args.options && typeof args.options === 'object' && !Array.isArray(args.options)
                        ? args.options as Record<string, unknown>
                        : { use_vision: true, use_ui_tree: true };
                    return callWindowsTool('windows_Snapshot', options);
                }
                return observed;
            }
            case 'task': {
                const text = typeof args.text === 'string' ? args.text.trim() : '';
                if (!text) return errorText('desktop_control action=task requires text.');
                const input: Record<string, unknown> = { text };
                if (typeof args.mode === 'string') input.mode = args.mode;
                if (typeof args.provider === 'string' && args.provider.trim()) input.provider = args.provider.trim();
                if (typeof args.decider === 'string' && args.decider.trim()) input.decider = args.decider.trim();
                return callFreefallTool('freefall_run_task', input);
            }
            case 'task_status': {
                if (typeof args.id !== 'number' || !Number.isFinite(args.id)) {
                    return errorText('desktop_control action=task_status requires numeric id.');
                }
                return callFreefallTool('freefall_task_status', { id: args.id });
            }
            case 'tasks':
                return callFreefallTool('freefall_tasks', {});
            case 'act': {
                const lines = Array.isArray(args.lines) ? args.lines.filter((line): line is string => typeof line === 'string') : [];
                if (!lines.length) return errorText('desktop_control action=act requires lines.');
                return callFreefallTool('freefall_act', { lines });
            }
            case 'point': {
                const instruction = typeof args.instruction === 'string' ? args.instruction.trim() : '';
                if (!instruction) return errorText('desktop_control action=point requires instruction.');
                return callFreefallTool('freefall_point', { instruction });
            }
            case 'stop':
                return callFreefallTool('freefall_stop', {});
            case 'set_mode': {
                const mode = typeof args.mode === 'string' ? args.mode : '';
                if (!['dry-run', 'background', 'drive', 'guide'].includes(mode)) {
                    return errorText('desktop_control action=set_mode requires mode dry-run, background, drive, or guide.');
                }
                return callFreefallTool('freefall_set_mode', { mode });
            }
        }
    }

    if (backend !== 'freefall' && await windowsReady()) {
        if (action === 'observe') {
            const options = args.options && typeof args.options === 'object' && !Array.isArray(args.options)
                ? args.options as Record<string, unknown>
                : { use_vision: true, use_ui_tree: true };
            return callWindowsTool('windows_Snapshot', options);
        }
        return errorText(
            `desktop_control action=${action} needs Freefall. Windows MCP remains available through windows_* tools for deterministic UI actions.`
        );
    }

    return errorText('No desktop automation backend is currently available.');
}
