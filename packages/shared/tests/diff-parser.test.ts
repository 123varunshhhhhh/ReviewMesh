import { describe, expect, it } from 'vitest';
import {
  isLineInDiff,
  parsePullRequestFile,
  parsePullRequestFiles,
  parseUnifiedPatch,
} from '../src/github/diff-parser.js';

describe('diff-parser', () => {
  it('parses multi-hunk unified patches with accurate old/new line numbers and diff positions', () => {
    const patch = [
      '@@ -10,4 +10,5 @@ function auth(req) {',
      '   const user = req.body.user;',
      '-  const query = "SELECT * FROM users WHERE id = " + user;',
      '+  const query = "SELECT * FROM users WHERE id = ?";',
      '+  const params = [user];',
      '   return db.exec(query);',
      '@@ -40,2 +41,3 @@ function logout() {',
      '   session.destroy();',
      '+  auditLog("logout");',
      ' }',
    ].join('\n');

    const parsed = parseUnifiedPatch(patch);
    expect(parsed.hunks).toHaveLength(2);
    expect(parsed.hunks[0]?.lines).toHaveLength(5);
    expect(parsed.hunks[1]?.lines).toHaveLength(3);

    // Line 10 is context, line 11 was deleted in old and replaced by two added lines (11, 12), line 13 is context
    expect(parsed.validRightLines).toEqual([10, 11, 12, 13, 41, 42, 43]);
    expect(parsed.lineToDiffPosition[10]).toBe(1);
    expect(parsed.lineToDiffPosition[11]).toBe(3); // after context (1) and del (2)
    expect(parsed.lineToDiffPosition[12]).toBe(4);
    expect(parsed.lineToDiffPosition[13]).toBe(5);
    // Position 6 is the second @@ hunk header
    expect(parsed.lineToDiffPosition[41]).toBe(7);
    expect(parsed.lineToDiffPosition[42]).toBe(8);
  });

  it('handles single-line hunks without line counts and no-newline markers', () => {
    const patch = [
      '@@ -1 +1,2 @@',
      '-oldLine',
      '\\ No newline at end of file',
      '+newLine1',
      '+newLine2',
    ].join('\n');

    const file = parsePullRequestFile({
      filename: 'src/index.ts',
      status: 'modified',
      additions: 2,
      deletions: 1,
      patch,
    });

    expect(file.hunks[0]?.oldLines).toBe(1);
    expect(file.hunks[0]?.newLines).toBe(2);
    expect(file.validRightLines).toEqual([1, 2]);
    expect(isLineInDiff(file, 1)).toBe(true);
    expect(isLineInDiff(file, 2)).toBe(true);
    expect(isLineInDiff(file, 99)).toBe(false);
  });

  it('handles binary or patchless files cleanly', () => {
    const parsed = parsePullRequestFiles([
      {
        filename: 'assets/logo.png',
        status: 'added',
        additions: 0,
        deletions: 0,
      },
      {
        filename: 'src/app.ts',
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch: '@@ -0,0 +1 @@\n+export const ok = true;\n',
      },
    ]);

    expect(parsed.totalFiles).toBe(2);
    expect(parsed.totalHunks).toBe(1);
    expect(parsed.files[0]?.validRightLines).toEqual([]);
    expect(parsed.files[1]?.validRightLines).toEqual([1]);
  });
});
