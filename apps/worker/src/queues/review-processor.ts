import {
  type Logger,
  type ParsedDiff,
  type ReviewDlqPayload,
  type ReviewJobPayload,
  ReviewJobPayloadSchema,
  withTraceId,
} from '@reviewmesh/shared';
import { toReviewDiffSummary } from '../services/diff-fetcher.js';
import type { WorkerRunStore } from '../services/run-repository.js';

export interface ReviewProcessorDeps {
  logger: Logger;
  store: WorkerRunStore;
  fetchDiff: (params: {
    installationId: number;
    owner: string;
    repo: string;
    prNumber: number;
  }) => Promise<ParsedDiff>;
}

export interface ExhaustedJobDeps {
  logger: Logger;
  store: WorkerRunStore;
  pushToDlq: (payload: ReviewDlqPayload) => Promise<void>;
}

export async function processReviewJob(
  rawPayload: ReviewJobPayload,
  deps: ReviewProcessorDeps,
): Promise<ParsedDiff> {
  const payload = ReviewJobPayloadSchema.parse(rawPayload);
  const log = withTraceId(deps.logger, payload.traceId);
  const startedAt = Date.now();

  log.info(
    {
      runId: payload.runId,
      repo: payload.repoFullName,
      prNumber: payload.prNumber,
      headSha: payload.headSha,
    },
    'Starting PR diff ingestion job',
  );

  await deps.store.markReviewing(payload.runId);

  const parsedDiff = await deps.fetchDiff({
    installationId: payload.installationId,
    owner: payload.owner,
    repo: payload.repo,
    prNumber: payload.prNumber,
  });

  const diffSummary = toReviewDiffSummary(parsedDiff);
  const durationMs = Date.now() - startedAt;
  const summary = `Parsed ${diffSummary.totalFiles} changed files (+${diffSummary.totalAdditions}/-${diffSummary.totalDeletions}) across ${diffSummary.totalHunks} hunks.`;

  for (const file of parsedDiff.files) {
    log.info(
      {
        runId: payload.runId,
        file: file.filename,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
        hunks: file.hunks.map((h) => h.header),
        mappedLineCount: file.validRightLines.length,
      },
      'Parsed PR file diff',
    );
  }

  await deps.store.recordDiffParsed({
    runId: payload.runId,
    traceId: payload.traceId,
    diffSummary,
    durationMs,
    summary,
  });

  log.info({ runId: payload.runId, durationMs, summary }, 'Completed Phase 2 diff ingestion');
  return parsedDiff;
}

export async function handleExhaustedReviewJob(
  input: {
    payload: ReviewJobPayload;
    jobId?: string | undefined;
    failedReason: string;
    attemptsMade: number;
  },
  deps: ExhaustedJobDeps,
): Promise<void> {
  const log = withTraceId(deps.logger, input.payload.traceId);

  await deps.store.markFailed(input.payload.runId, input.payload.traceId, input.failedReason);

  const dlqPayload: ReviewDlqPayload = {
    traceId: input.payload.traceId,
    runId: input.payload.runId,
    ...(input.jobId !== undefined ? { jobId: input.jobId } : {}),
    failedReason: input.failedReason,
    attemptsMade: input.attemptsMade,
    failedAt: new Date().toISOString(),
    originalJob: input.payload,
  };

  await deps.pushToDlq(dlqPayload);

  log.error(
    {
      runId: input.payload.runId,
      jobId: input.jobId,
      attemptsMade: input.attemptsMade,
      failedReason: input.failedReason,
    },
    'Moved exhausted review job to dead-letter queue',
  );
}
