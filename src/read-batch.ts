import type { ServerResult } from './types.js';

export const READ_BATCH_TOOLS = ['list_directory', 'get_file_info', 'read_file'] as const;
type ReadTool = typeof READ_BATCH_TOOLS[number];
type Operation = { tool: ReadTool; arguments: Record<string, unknown> };
const MAX_OPERATIONS = 12;
const CONCURRENCY = 4;

export async function executeReadBatch(
  input: unknown,
  execute: (tool: ReadTool, args: Record<string, unknown>) => Promise<ServerResult>
): Promise<ServerResult> {
  const operations = (input as { operations?: Operation[] } | undefined)?.operations;
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > MAX_OPERATIONS) {
    return { isError: true, content: [{ type: 'text', text: 'Provide 1 to 12 read operations.' }] };
  }
  for (const op of operations) {
    if (!op || !READ_BATCH_TOOLS.includes(op.tool) || !op.arguments ||
        typeof op.arguments !== 'object' || Array.isArray(op.arguments) ||
        (op.tool === 'read_file' && op.arguments.isUrl === true)) {
      return { isError: true, content: [{ type: 'text', text: 'Only local read_file, list_directory and get_file_info operations are supported.' }] };
    }
  }

  const batch: Operation[] = operations;
  const results: ServerResult[] = new Array(batch.length);
  let cursor = 0;
  async function worker() {
    while (cursor < batch.length) {
      const index = cursor++;
      const op = batch[index];
      try {
        results[index] = await execute(op.tool, op.arguments);
      } catch (error) {
        results[index] = { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, operations.length) }, worker));
  return {
    content: results.flatMap((result, index) => [
      { type: 'text' as const, text: `[${index + 1}] ${operations[index].tool}${result.isError ? ' (error)' : ''}` },
      ...result.content
    ]),
    ...(results.every(result => result.isError) ? { isError: true } : {})
  };
}
