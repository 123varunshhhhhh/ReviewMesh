import type { Octokit } from '@octokit/rest';
import {
  type ParsedDiff,
  parsePullRequestFiles,
  type RawPullRequestFile,
  type ReviewDiffSummary,
} from '@reviewmesh/shared';

export interface FetchPrDiffInput {
  owner: string;
  repo: string;
  prNumber: number;
}

export async function fetchPullRequestDiff(
  octokit: Octokit,
  input: FetchPrDiffInput,
): Promise<ParsedDiff> {
  const files = await octokit.paginate(octokit.rest.pulls.listFiles, {
    owner: input.owner,
    repo: input.repo,
    pull_number: input.prNumber,
    per_page: 100,
  });

  const rawFiles: RawPullRequestFile[] = files.map((file) => ({
    filename: file.filename,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    ...(file.previous_filename ? { previous_filename: file.previous_filename } : {}),
    ...(file.patch !== undefined ? { patch: file.patch } : {}),
  }));

  return parsePullRequestFiles(rawFiles);
}

export function toReviewDiffSummary(parsed: ParsedDiff): ReviewDiffSummary {
  return {
    totalFiles: parsed.totalFiles,
    totalAdditions: parsed.totalAdditions,
    totalDeletions: parsed.totalDeletions,
    totalHunks: parsed.totalHunks,
    files: parsed.files.map((file) => ({
      filename: file.filename,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      hunkCount: file.hunks.length,
      validRightLineCount: file.validRightLines.length,
    })),
  };
}
