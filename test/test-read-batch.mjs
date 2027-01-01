import test from 'node:test';
import assert from 'node:assert/strict';
import { executeReadBatch } from '../dist/read-batch.js';

test('rejects writes, URL reads and oversized batches before executing', async () => {
  let calls = 0;
  const execute = async () => { calls++; return { content: [] }; };
  for (const operations of [
    [{ tool: 'write_file', arguments: {} }],
    [{ tool: 'read_file', arguments: { isUrl: true, path: 'https://example.com' } }],
    Array.from({ length: 13 }, () => ({ tool: 'list_directory', arguments: { path: '.' } }))
  ]) {
    assert.equal((await executeReadBatch({ operations }, execute)).isError, true);
  }
  assert.equal(calls, 0);
});

test('runs at most four reads concurrently and preserves result order', async () => {
  let active = 0;
  let peak = 0;
  const operations = Array.from({ length: 8 }, (_, i) => ({
    tool: 'get_file_info', arguments: { path: String(i) }
  }));
  const result = await executeReadBatch({ operations }, async (_, args) => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 5 + (8 - Number(args.path))));
    active--;
    return { content: [{ type: 'text', text: args.path }] };
  });
  assert.equal(peak, 4);
  assert.deepEqual(result.content.filter((_, i) => i % 2 === 1).map(c => c.text),
    operations.map(op => op.arguments.path));
});

test('reports individual errors without losing successful reads', async () => {
  const result = await executeReadBatch({ operations: [
    { tool: 'read_file', arguments: { path: 'bad' } },
    { tool: 'read_file', arguments: { path: 'good' } }
  ] }, async (_, args) => {
    if (args.path === 'bad') throw new Error('not found');
    return { content: [{ type: 'text', text: 'ok' }] };
  });
  assert.notEqual(result.isError, true);
  assert.ok(result.content.some(c => c.text === 'not found'));
  assert.ok(result.content.some(c => c.text === 'ok'));
});
