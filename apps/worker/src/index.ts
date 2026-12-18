import {
  createDockerSandboxAdapter,
  DockerSandbox,
  FixerAgent,
  GeminiEmbeddingProvider,
  GeminiLLMProvider,
  MongoStyleVectorStore,
  PerformanceAgent,
  PlannerAgent,
  RepoStyleRagService,
  ReviewerAgent,
  ReviewOrchestrator,
  SecurityAgent,
  StyleAgent,
  TestAgent,
} from '@reviewmesh/agents';
import { Worker } from 'bullmq';
import {
  connectMongo,
  createLogger,
  createReviewDlq,
  disconnectMongo,
  GitHubAppAuthService,
  loadEnv,
  parseBullMqConnectionOptions,
  requireGitHubAppCredentials,
  REVIEW_DLQ_NAME,
  REVIEW_QUEUE_NAME,
  type ReviewJobPayload,
} from '@reviewmesh/shared';
import { handleExhaustedReviewJob, processReviewJob } from './queues/review-processor.js';
import { fetchPullRequestDiff } from './services/diff-fetcher.js';
import { MongoWorkerRunStore } from './services/run-repository.js';
import { createPrWorkspaceSnapshot } from './services/workspace-snapshot.js';

async function startWorker(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger({ service: 'reviewmesh-worker', level: env.LOG_LEVEL });

  await connectMongo(env.MONGODB_URI);
  logger.info('Worker connected to MongoDB');

  let authService: GitHubAppAuthService | undefined;
  try {
    authService = new GitHubAppAuthService(requireGitHubAppCredentials(env));
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      'GitHub App credentials not configured yet; jobs requiring GitHub API will fail until .env is populated',
    );
  }

  let orchestrator: ReviewOrchestrator | undefined;
  if (env.GEMINI_API_KEY) {
    const llm = new GeminiLLMProvider({
      apiKey: env.GEMINI_API_KEY,
      fastModel: env.GEMINI_MODEL_FAST,
      reasoningModel: env.GEMINI_MODEL_REASONING,
    });
    const baseAgentOpts = {
      defaultMaxSteps: env.AGENT_MAX_STEPS,
      defaultStepTimeoutMs: env.AGENT_STEP_TIMEOUT_MS,
      defaultTokenBudget: env.RUN_TOKEN_BUDGET,
    };
    const planner = new PlannerAgent({ llm, ...baseAgentOpts });
    const security = new SecurityAgent({ llm, ...baseAgentOpts });
    const performance = new PerformanceAgent({ llm, ...baseAgentOpts });
    const style = new StyleAgent({
      llm,
      ...baseAgentOpts,
      ragService: new RepoStyleRagService({
        embedder: new GeminiEmbeddingProvider({ apiKey: env.GEMINI_API_KEY }),
        store: new MongoStyleVectorStore(),
      }),
    });

    const reviewer = new ReviewerAgent({
      minConfidence: 0.6,
      logger: logger.child({ agent: 'reviewer' }),
    });

    const specialists = { security, performance, style };
    let sandboxStages: { test: TestAgent; fixer: FixerAgent } | undefined;
    if (!env.REVIEWMESH_STATIC_REVIEW_ONLY) {
      const sandbox = new DockerSandbox({
        defaultTimeoutMs: env.SANDBOX_TIMEOUT_MS,
        maxConcurrency: env.SANDBOX_MAX_CONCURRENCY,
      });
      const test = new TestAgent({
        llm,
        ...baseAgentOpts,
        defaultMaxSteps: Math.max(env.AGENT_MAX_STEPS, 10),
        sandboxAdapter: createDockerSandboxAdapter(sandbox),
      });

      const fixer = new FixerAgent({
        llm,
        ...baseAgentOpts,
        defaultMaxSteps: Math.max(env.AGENT_MAX_STEPS, 12), // Fixer needs more steps (3 attempts * ~4 steps each)
        sandboxAdapter: createDockerSandboxAdapter(sandbox),
        maxAttemptsPerFinding: 3,
        minConfidenceThreshold: 0.9,
      });

      sandboxStages = { test, fixer };
    }

    orchestrator = new ReviewOrchestrator({
      planner,
      specialists: { ...specialists, ...(sandboxStages ? { test: sandboxStages.test } : {}) },
      reviewer,
      ...(sandboxStages ? { fixer: sandboxStages.fixer } : {}),
    });
    logger.info(
      {
        modelFast: env.GEMINI_MODEL_FAST,
        staticReviewOnly: env.REVIEWMESH_STATIC_REVIEW_ONLY,
      },
      'Initialized Gemini multi-agent orchestrator',
    );
  } else {
    logger.warn(
      'GEMINI_API_KEY not configured; worker will parse diffs without running LLM Planner',
    );
  }

  const connection = parseBullMqConnectionOptions(env.REDIS_URL);
  const dlq = createReviewDlq(connection);
  const store = new MongoWorkerRunStore();

  const worker = new Worker<ReviewJobPayload>(
    REVIEW_QUEUE_NAME,
    async (job) => {
      const pullRequest = `${job.data.repoFullName}#${job.data.prNumber}`;
      if (env.REVIEWMESH_STAGING_PR && pullRequest !== env.REVIEWMESH_STAGING_PR) {
        logger.warn(
          { jobId: job.id },
          'Ignoring review job outside the staging pull request scope',
        );
        return;
      }

      const credentials = authService ?? new GitHubAppAuthService(requireGitHubAppCredentials(env));
      const installationOctokit = credentials.getInstallationOctokit(job.data.installationId);

      await processReviewJob(job.data, {
        logger,
        store,
        orchestrator,
        maxSteps: env.AGENT_MAX_STEPS,
        stepTimeoutMs: env.AGENT_STEP_TIMEOUT_MS,
        tokenBudget: env.RUN_TOKEN_BUDGET,
        fetchDiff: ({ installationId, owner, repo, prNumber }) => {
          const octokit = credentials.getInstallationOctokit(installationId);
          return fetchPullRequestDiff(octokit, { owner, repo, prNumber });
        },
        createWorkspace: ({ installationId, owner, repo, headSha, runId, diffFiles }) => {
          const octokit = credentials.getInstallationOctokit(installationId);
          return createPrWorkspaceSnapshot({
            octokit,
            owner,
            repo,
            headSha,
            runId,
            diffFiles,
          });
        },
        commentPoster: { octokit: installationOctokit },
      });
    },
    {
      connection,
      concurrency: 5,
    },
  );

  worker.on('failed', (job, err) => {
    if (!job) {
      logger.error({ err: err.message }, 'BullMQ job failed with missing job metadata');
      return;
    }

    const maxAttempts = job.opts.attempts ?? 1;
    logger.warn(
      {
        traceId: job.data.traceId,
        runId: job.data.runId,
        jobId: job.id,
        attemptsMade: job.attemptsMade,
        maxAttempts,
        err: err.message,
      },
      'Review job attempt failed',
    );

    if (job.attemptsMade >= maxAttempts) {
      void handleExhaustedReviewJob(
        {
          payload: job.data,
          jobId: job.id,
          failedReason: err.message,
          attemptsMade: job.attemptsMade,
        },
        {
          logger,
          store,
          pushToDlq: async (dlqPayload) => {
            await dlq.add(REVIEW_DLQ_NAME, dlqPayload);
          },
        },
      ).catch((dlqErr: unknown) => {
        logger.error(
          { err: dlqErr instanceof Error ? dlqErr.message : String(dlqErr) },
          'Failed to route exhausted job to DLQ',
        );
      });
    }
  });

  worker.on('error', (err) => {
    logger.error({ err: err.message }, 'BullMQ worker error');
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down ReviewMesh worker');
    await worker.close();
    await Promise.allSettled([dlq.close(), disconnectMongo()]);
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  logger.info({ queue: REVIEW_QUEUE_NAME }, 'ReviewMesh worker listening for PR review jobs');
}

startWorker().catch((err: unknown) => {
  console.error('Fatal worker startup error:', err);
  process.exit(1);
});
