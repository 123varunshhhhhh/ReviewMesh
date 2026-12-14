import { describe, expect, it, vi } from 'vitest';
import {
  createLogger,
  parsePullRequestFiles,
  type ReviewDlqPayload,
  type ReviewJobPayload,
} from '@reviewmesh/shared';
import { handleExhaustedReviewJob, processReviewJob } from '../src/queues/review-processor.js';
import type { RecordDiffParsedInput, WorkerRunStore } from '../src/services/run-repository.js';

const sampleJob: ReviewJobPayload = {
  traceId: 'trace-abc-123',
  runId: 'run-mongo-99',
  deliveryId: 'delivery-42',
  installationId: 777,
  repositoryId: 'repo-1',
  repoFullName: 'octocat/demo',
  owner: 'octocat',
  repo: 'demo',
  prNumber: 5,
  headSha: 'abcdef1234567',
  baseSha: '0000000000000',
  headRef: 'feat/test',
  baseRef: 'main',
  prTitle: 'Add test route',
  prAuthor: 'octocat',
};

function createTestStore() {
  const calls: string[] = [];
  const recordedInputs: RecordDiffParsedInput[] = [];
  const store: WorkerRunStore = {
    markReviewing: vi.fn((runId: string) => {
      calls.push(`reviewing:${runId}`);
      return Promise.resolve();
    }),
    recordDiffParsed: vi.fn((input: RecordDiffParsedInput) => {
      calls.push(`completed:${input.runId}:${input.diffSummary.totalFiles}`);
      recordedInputs.push(input);
      return Promise.resolve();
    }),
    markFailed: vi.fn((runId: string) => {
      calls.push(`failed:${runId}`);
      return Promise.resolve();
    }),
  };
  return { store, calls, recordedInputs };
}

describe('review-processor', () => {
  it('marks run reviewing, fetches and logs parsed diff, and persists diff summary', async () => {
    const { store, calls, recordedInputs } = createTestStore();
    const parsedDiff = parsePullRequestFiles([
      {
        filename: 'src/app.ts',
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch: '@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;\n',
      },
    ]);

    const result = await processReviewJob(sampleJob, {
      logger: createLogger({ service: 'worker-test', level: 'silent', pretty: false }),
      store,
      fetchDiff: () => Promise.resolve(parsedDiff),
    });

    expect(result.totalFiles).toBe(1);
    expect(calls).toEqual(['reviewing:run-mongo-99', 'completed:run-mongo-99:1']);
    expect(recordedInputs).toHaveLength(1);
    expect(recordedInputs[0]).toMatchObject({
      runId: 'run-mongo-99',
      traceId: 'trace-abc-123',
      diffSummary: {
        totalFiles: 1,
        totalAdditions: 1,
        totalHunks: 1,
      },
    });
  });

  it('marks ReviewRun failed and routes exhausted job to DLQ', async () => {
    const { store, calls } = createTestStore();
    const dlqItems: ReviewDlqPayload[] = [];

    await handleExhaustedReviewJob(
      {
        payload: sampleJob,
        jobId: 'job-1',
        failedReason: 'Octokit 502 Bad Gateway',
        attemptsMade: 3,
      },
      {
        logger: createLogger({ service: 'worker-test', level: 'silent', pretty: false }),
        store,
        pushToDlq: (item) => {
          dlqItems.push(item);
          return Promise.resolve();
        },
      },
    );

    expect(calls).toEqual(['failed:run-mongo-99']);
    expect(dlqItems).toHaveLength(1);
    expect(dlqItems[0]).toMatchObject({
      traceId: 'trace-abc-123',
      runId: 'run-mongo-99',
      jobId: 'job-1',
      failedReason: 'Octokit 502 Bad Gateway',
      attemptsMade: 3,
    });
  });
});
