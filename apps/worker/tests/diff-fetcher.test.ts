import { describe, expect, it, vi } from 'vitest';
import type { Octokit } from '@octokit/rest';
import { fetchPullRequestDiff, toReviewDiffSummary } from '../src/services/diff-fetcher.js';

describe('fetchPullRequestDiff', () => {
  it('fetches paginated PR files via Octokit and parses hunks with line mappings', async () => {
    const mockPaginate = vi.fn(() =>
      Promise.resolve([
        {
          filename: 'src/routes/login.ts',
          status: 'modified',
          additions: 2,
          deletions: 1,
          patch:
            '@@ -5,3 +5,4 @@ app.post("/login", () => {\n const id = req.body.id;\n-const sql = "SELECT * FROM users WHERE id=" + id;\n+const sql = "SELECT * FROM users WHERE id=?";\n+const params = [id];\n });\n',
        },
        {
          filename: 'README.md',
          status: 'added',
          additions: 1,
          deletions: 0,
          patch: '@@ -0,0 +1 @@\n+# ReviewMesh\n',
        },
      ]),
    );

    const fakeOctokit = {
      paginate: mockPaginate,
      rest: {
        pulls: {
          listFiles: vi.fn(),
        },
      },
    } as unknown as Octokit;

    const parsed = await fetchPullRequestDiff(fakeOctokit, {
      owner: 'octocat',
      repo: 'demo',
      prNumber: 7,
    });

    expect(mockPaginate).toHaveBeenCalledWith(fakeOctokit.rest.pulls.listFiles, {
      owner: 'octocat',
      repo: 'demo',
      pull_number: 7,
      per_page: 100,
    });

    expect(parsed.totalFiles).toBe(2);
    expect(parsed.totalAdditions).toBe(3);
    expect(parsed.totalDeletions).toBe(1);
    expect(parsed.totalHunks).toBe(2);
    expect(parsed.files[0]?.validRightLines).toEqual([5, 6, 7, 8]);

    const summary = toReviewDiffSummary(parsed);
    expect(summary.files).toEqual([
      {
        filename: 'src/routes/login.ts',
        status: 'modified',
        additions: 2,
        deletions: 1,
        hunkCount: 1,
        validRightLineCount: 4,
      },
      {
        filename: 'README.md',
        status: 'added',
        additions: 1,
        deletions: 0,
        hunkCount: 1,
        validRightLineCount: 1,
      },
    ]);
  });
});
