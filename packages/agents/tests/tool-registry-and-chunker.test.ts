import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger, parsePullRequestFiles } from '@reviewmesh/shared';
import { chunkPullRequestDiff } from '../src/core/diff-chunker.js';
import { createDefaultToolRegistry, PathTraversalError } from '../src/tools/tool-registry.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe('ToolRegistry', () => {
  it('reads slices inside workspace and blocks path traversal', async () => {
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'reviewmesh-tools-'));
    tempDirs.push(workspace);
    await fs.mkdir(path.join(workspace, 'src'), { recursive: true });
    await fs.mkdir(path.join(workspace, 'node_modules', 'pkg'), { recursive: true });
    await fs.writeFile(
      path.join(workspace, 'src', 'app.ts'),
      'line1\nline2\nconst secret = 123;\nline4',
      'utf8',
    );
    await fs.writeFile(path.join(workspace, 'node_modules', 'pkg', 'index.js'), 'secret', 'utf8');

    const registry = createDefaultToolRegistry();
    const ctx = {
      workspacePath: workspace,
      logger: createLogger({ service: 'tools-test', level: 'silent', pretty: false }),
      traceId: 'trace-tools',
    };

    expect(
      registry
        .list()
        .map((t) => t.name)
        .sort(),
    ).toEqual(['readFile', 'runESLint', 'runInSandbox', 'runSemgrep', 'searchRepo']);

    const readRes = await registry.invoke<{ content: string; totalLines: number }>(
      'readFile',
      { path: 'src/app.ts', startLine: 2, endLine: 3 },
      ctx,
    );
    expect(readRes.content).toBe('line2\nconst secret = 123;');
    expect(readRes.totalLines).toBe(4);

    await expect(registry.invoke('readFile', { path: '../outside.txt' }, ctx)).rejects.toThrow(
      PathTraversalError,
    );

    const searchRes = await registry.invoke<{ matches: Array<{ file: string; line: number }> }>(
      'searchRepo',
      { query: 'secret' },
      ctx,
    );
    expect(searchRes.matches).toEqual([
      { file: 'src/app.ts', line: 3, preview: 'const secret = 123;' },
    ]);

    await expect(registry.invoke('runInSandbox', { command: ['node', '-v'] }, ctx)).rejects.toThrow(
      'Docker sandbox runner is required',
    );
  });
});

describe('DiffChunker', () => {
  it('skips lockfiles/binaries and splits oversized diffs across chunks', () => {
    const bigLine = 'const x = "' + 'a'.repeat(400) + '";';
    const patch1 = `@@ -1,1 +1,4 @@\n context\n+${bigLine}\n+${bigLine}\n+${bigLine}\n`;
    const patch2 = `@@ -20,1 +23,4 @@\n context\n+${bigLine}\n+${bigLine}\n+${bigLine}\n`;

    const parsed = parsePullRequestFiles([
      {
        filename: 'pnpm-lock.yaml',
        status: 'modified',
        additions: 500,
        deletions: 200,
        patch: '@@ -1 +1 @@\n+a\n',
      },
      { filename: 'assets/icon.png', status: 'added', additions: 0, deletions: 0 },
      {
        filename: 'src/big.ts',
        status: 'modified',
        additions: 6,
        deletions: 0,
        patch: `${patch1}${patch2}`,
      },
      {
        filename: 'src/small.ts',
        status: 'added',
        additions: 1,
        deletions: 0,
        patch: '@@ -0,0 +1 @@\n+export const y = 1;\n',
      },
    ]);

    const result = chunkPullRequestDiff(parsed.files, {
      maxCharsPerChunk: 1500,
      maxFilesPerChunk: 4,
    });
    expect(result.skippedFiles).toEqual([
      { filename: 'pnpm-lock.yaml', reason: 'generated_or_lockfile' },
      { filename: 'assets/icon.png', reason: 'binary_or_patch_truncated' },
    ]);
    expect(result.totalReviewableFiles).toBe(2);
    expect(result.chunks.length).toBeGreaterThanOrEqual(2);
    const bigParts = result.chunks.flatMap((c) =>
      c.items.filter((i) => i.filename === 'src/big.ts'),
    );
    expect(bigParts.length).toBe(2);
    expect(bigParts[0]?.partIndex).toBe(1);
    expect(bigParts[0]?.totalParts).toBe(2);
  });
});
