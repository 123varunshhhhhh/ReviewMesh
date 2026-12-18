import type { PostReviewResult, ReviewOrchestrator } from '@reviewmesh/agents';
import { CommentPoster } from '@reviewmesh/agents';
import type { Octokit } from '@octokit/rest';
import {
  type DiffFile,
  emptySeverityCounts,
  type Finding,
  type Logger,
  type ParsedDiff,
  type ReviewDlqPayload,
  type ReviewJobPayload,
  ReviewJobPayloadSchema,
  type SeverityCounts,
  withTraceId,
} from '@reviewmesh/shared';
import { toReviewDiffSummary } from '../services/diff-fetcher.js';
import type { WorkerRunStore } from '../services/run-repository.js';
import type { WorkspaceSnapshot } from '../services/workspace-snapshot.js';

export interface ReviewProcessorDeps {
  logger: Logger;
  store: WorkerRunStore;
  fetchDiff: (params: {
    installationId: number;
    owner: string;
    repo: string;
    prNumber: number;
  }) => Promise<ParsedDiff>;
  createWorkspace?: (params: {
    installationId: number;
    owner: string;
    repo: string;
    headSha: string;
    runId: string;
    diffFiles: readonly DiffFile[];
  }) => Promise<WorkspaceSnapshot>;
  orchestrator?: ReviewOrchestrator | undefined;
  workspacePath?: string | undefined;
  maxSteps?: number | undefined;
  stepTimeoutMs?: number | undefined;
  tokenBudget?: number | undefined;
  commentPoster?: { octokit: Octokit } | undefined;
}

export interface ExhaustedJobDeps {
  logger: Logger;
  store: WorkerRunStore;
  pushToDlq: (payload: ReviewDlqPayload) => Promise<void>;
}

function countBySeverity(findings: readonly Finding[]): SeverityCounts {
  const counts = emptySeverityCounts();
  for (const finding of findings) {
    counts[finding.severity] += 1;
  }
  return counts;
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
    'Starting PR review job',
  );

  await deps.store.markReviewing(payload.runId);

  const parsedDiff = await deps.fetchDiff({
    installationId: payload.installationId,
    owner: payload.owner,
    repo: payload.repo,
    prNumber: payload.prNumber,
  });

  const diffSummary = toReviewDiffSummary(parsedDiff);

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

  await deps.store.recordAgentStep({
    runId: payload.runId,
    traceId: payload.traceId,
    agent: 'planner',
    stepNumber: 0,
    actionType: 'tool_call',
    toolName: 'fetchAndParseDiff',
    status: 'completed',
    inputSummary: `Fetching PR #${payload.prNumber} diff`,
    outputSummary: `Parsed ${diffSummary.totalFiles} files (+${diffSummary.totalAdditions}/-${diffSummary.totalDeletions})`,
    tokensUsed: 0,
    durationMs: Date.now() - startedAt,
  });

  if (!deps.orchestrator) {
    const durationMs = Date.now() - startedAt;
    const summary = `Parsed ${diffSummary.totalFiles} changed files (+${diffSummary.totalAdditions}/-${diffSummary.totalDeletions}) across ${diffSummary.totalHunks} hunks (LLM planner skipped: GEMINI_API_KEY not configured).`;
    await deps.store.recordReviewCompleted({
      runId: payload.runId,
      repositoryId: payload.repositoryId,
      traceId: payload.traceId,
      status: 'completed',
      diffSummary,
      durationMs,
      summary,
    });
    log.info({ runId: payload.runId, durationMs, summary }, 'Completed diff ingestion');
    return parsedDiff;
  }

  const snapshot = deps.createWorkspace
    ? await deps.createWorkspace({
        installationId: payload.installationId,
        owner: payload.owner,
        repo: payload.repo,
        headSha: payload.headSha,
        runId: payload.runId,
        diffFiles: parsedDiff.files,
      })
    : undefined;

  try {
    const settings = await deps.store.getRepositorySettings(payload.repositoryId);
    const orchestrationResult = await deps.orchestrator.runReview(
      {
        traceId: payload.traceId,
        runId: payload.runId,
        repoFullName: payload.repoFullName,
        workspacePath: snapshot?.workspacePath ?? deps.workspacePath ?? process.cwd(),
        prNumber: payload.prNumber,
        prTitle: payload.prTitle,
        prAuthor: payload.prAuthor,
        headSha: payload.headSha,
        baseSha: payload.baseSha,
        diffFiles: parsedDiff.files,
        settings,
        logger: deps.logger,
        ...(deps.maxSteps !== undefined ? { maxSteps: deps.maxSteps } : {}),
        ...(deps.stepTimeoutMs !== undefined ? { stepTimeoutMs: deps.stepTimeoutMs } : {}),
        ...(deps.tokenBudget !== undefined ? { tokenBudget: deps.tokenBudget } : {}),
        onStep: async (event) => {
          await deps.store.recordAgentStep(event);
        },
      },
      {
        onPlanCreated: async (plan) => {
          log.info(
            {
              runId: payload.runId,
              prNumber: payload.prNumber,
              riskLevel: plan.riskLevel,
              plan,
            },
            'Planner generated PR review plan',
          );
          await deps.store.savePlan(payload.runId, plan);
        },
      },
    );

    const severityCounts = countBySeverity(orchestrationResult.findings);
    const durationMs = Date.now() - startedAt;

    await deps.store.recordReviewCompleted({
      runId: payload.runId,
      repositoryId: payload.repositoryId,
      traceId: payload.traceId,
      status: orchestrationResult.status,
      diffSummary,
      durationMs,
      summary: orchestrationResult.plan.summary,
      plan: orchestrationResult.plan,
      totalTokens: orchestrationResult.tokenUsage.totalTokens,
      findings: orchestrationResult.findings,
      severityCounts,
    });

    log.info(
      {
        runId: payload.runId,
        status: orchestrationResult.status,
        durationMs,
        totalTokens: orchestrationResult.tokenUsage.totalTokens,
        findingCount: orchestrationResult.findings.length,
        severityCounts,
      },
      'Completed multi-agent PR review orchestration',
    );

    // Post review comments to GitHub if commentPoster is available
    if (deps.commentPoster && orchestrationResult.findings.length > 0) {
      try {
        const poster = new CommentPoster({
          octokit: deps.commentPoster.octokit,
          owner: payload.owner,
          repo: payload.repo,
          pullNumber: payload.prNumber,
          commitSha: payload.headSha,
          logger: deps.logger,
        });
        if (await deps.store.claimGitHubPublication(payload.runId)) {
          let result: PostReviewResult;
          try {
            result = await poster.postReview(orchestrationResult.findings);
          } catch (error) {
            await deps.store.markGitHubPublicationFailed(payload.runId);
            throw error;
          }
          await deps.store.saveGitHubPublication(payload.runId, result);
          log.info(
            { runId: payload.runId, githubReviewId: result.reviewId },
            'Saved GitHub review publication',
          );
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        log.error(
          { runId: payload.runId, err: message },
          'Failed to post review comments to GitHub (review still saved)',
        );
      }
    }

    return parsedDiff;
  } finally {
    await snapshot?.cleanup();
  }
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
