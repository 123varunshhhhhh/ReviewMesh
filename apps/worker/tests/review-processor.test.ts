import type { Octokit } from '@octokit/rest';
import { describe, expect, it, vi } from 'vitest';
import {
  type Agent,
  type AgentStepEvent,
  createLogger,
  type Finding,
  parsePullRequestFiles,
  type RepositorySettings,
  type ReviewDlqPayload,
  type ReviewJobPayload,
  type ReviewPlan,
} from '@reviewmesh/shared';
import {
  type LLMProvider,
  PlannerAgent,
  ReviewerAgent,
  ReviewOrchestrator,
} from '@reviewmesh/agents';
import { handleExhaustedReviewJob, processReviewJob } from '../src/queues/review-processor.js';
import type { RecordReviewCompletedInput, WorkerRunStore } from '../src/services/run-repository.js';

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

const defaultSettings: RepositorySettings = {
  enabledAgents: ['security', 'performance', 'test', 'style'],
  severityThreshold: 'low',
  autoFixEnabled: true,
  maxFixAttempts: 3,
};

function createTestStore() {
  const calls: string[] = [];
  const completedInputs: RecordReviewCompletedInput[] = [];
  const steps: AgentStepEvent[] = [];
  const plans: ReviewPlan[] = [];

  const store = {
    markReviewing: vi.fn((runId: string) => {
      calls.push(`reviewing:${runId}`);
      return Promise.resolve();
    }),
    getRepositorySettings: vi.fn(() => Promise.resolve(defaultSettings)),
    recordAgentStep: vi.fn((event: AgentStepEvent) => {
      steps.push(event);
      return Promise.resolve();
    }),
    savePlan: vi.fn((_runId: string, plan: ReviewPlan) => {
      plans.push(plan);
      return Promise.resolve();
    }),
    recordReviewCompleted: vi.fn((input: RecordReviewCompletedInput) => {
      calls.push(`completed:${input.runId}:${input.diffSummary.totalFiles}`);
      completedInputs.push(input);
      return Promise.resolve();
    }),
    claimGitHubPublication: vi.fn(() => Promise.resolve(true)),
    saveGitHubPublication: vi.fn<WorkerRunStore['saveGitHubPublication']>(() => Promise.resolve()),
    markGitHubPublicationFailed: vi.fn(() => Promise.resolve()),
    markFailed: vi.fn((runId: string) => {
      calls.push(`failed:${runId}`);
      return Promise.resolve();
    }),
  } satisfies WorkerRunStore;
  return { store, calls, completedInputs, steps, plans };
}

describe('review-processor', () => {
  it('marks run reviewing, fetches diff, and persists summary when orchestrator is omitted', async () => {
    const { store, calls, completedInputs } = createTestStore();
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
    expect(completedInputs).toHaveLength(1);
    expect(completedInputs[0]).toMatchObject({
      runId: 'run-mongo-99',
      traceId: 'trace-abc-123',
      status: 'completed',
      diffSummary: {
        totalFiles: 1,
        totalAdditions: 1,
        totalHunks: 1,
      },
    });
  });

  it('saves exactly the GitHub review and inline comment from a benign style review', async () => {
    const { store } = createTestStore();
    const file = 'src/format.ts';
    const parsedDiff = parsePullRequestFiles([
      {
        filename: file,
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch:
          '@@ -1 +1,2 @@\n export const title = "Menu";\n+export const default_page_size = 25;\n',
      },
    ]);
    const planData: ReviewPlan = {
      summary: 'Review naming in the formatting helper.',
      riskLevel: 'low',
      tasks: [
        {
          agent: 'style',
          files: [file],
          priority: 'low',
          rationale: 'Check the local naming convention.',
        },
      ],
    };
    const llm: LLMProvider = {
      name: 'mock-gemini',
      generateJSON: (request) =>
        Promise.resolve({
          data: request.schema.parse(planData),
          rawText: JSON.stringify(planData),
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          model: 'fixture',
          attempts: 1,
        }),
    };
    const evidence = 'export const default_page_size = 25;';
    const finding: Finding = {
      agent: 'style',
      file,
      line: 2,
      severity: 'low',
      category: 'style',
      message: 'Use camelCase for the exported constant.',
      confidence: 0.98,
      evidence,
    };
    store.getRepositorySettings.mockResolvedValue({
      ...defaultSettings,
      enabledAgents: ['style'],
      autoFixEnabled: false,
    });
    store.claimGitHubPublication.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const reviewUrl = 'https://github.com/octocat/demo/pull/5#pullrequestreview-42';
    const createReview = vi.fn(() =>
      Promise.resolve({
        data: { id: 42, html_url: reviewUrl, submitted_at: '2026-12-18T08:00:00Z' },
      }),
    );
    const createCheck = vi.fn(() => Promise.resolve({ data: { id: 84 } }));
    const octokit = {
      pulls: { createReview },
      checks: { create: createCheck },
    } as unknown as Octokit;
    const orchestrator = new ReviewOrchestrator({
      planner: new PlannerAgent({ llm }),
      specialists: { style: { name: 'style', run: () => Promise.resolve([finding]) } },
      reviewer: new ReviewerAgent(),
    });
    const deps = {
      logger: createLogger({ service: 'worker-publication-test', level: 'silent', pretty: false }),
      store,
      fetchDiff: () => Promise.resolve(parsedDiff),
      orchestrator,
      commentPoster: { octokit },
    };

    await processReviewJob(sampleJob, deps);
    await processReviewJob(sampleJob, deps);

    expect(createReview).toHaveBeenCalledTimes(1);
    const snapshot = store.saveGitHubPublication.mock.calls[0]?.[1];
    expect(snapshot).toMatchObject({
      reviewId: 42,
      reviewUrl,
      checkRunId: 84,
      event: 'COMMENT',
      postedAt: new Date('2026-12-18T08:00:00Z'),
    });
    expect(snapshot?.body).toContain('Found **1 issue**');
    expect(snapshot?.comments).toHaveLength(1);
    const inline = snapshot?.comments[0];
    expect(inline).toMatchObject({ path: file, line: 2, position: 2 });
    expect(inline?.body).toContain(evidence);
    expect(createReview).toHaveBeenCalledWith(
      expect.objectContaining({
        body: snapshot?.body,
        comments: [{ path: file, position: inline?.position, body: inline?.body }],
      }),
    );
    expect(store.markGitHubPublicationFailed).not.toHaveBeenCalled();
  });

  it('runs Planner + specialist agents, persists findings & severityCounts, and cleans up workspace', async () => {
    const { store, completedInputs, steps, plans } = createTestStore();
    const parsedDiff = parsePullRequestFiles([
      {
        filename: 'src/routes/login.ts',
        status: 'modified',
        additions: 2,
        deletions: 0,
        patch:
          '@@ -1,1 +1,3 @@\n import express from "express";\n+const sql = "SELECT * FROM users WHERE id=" + req.query.id;\n+db.query(sql);\n',
      },
    ]);

    const mockLlm: LLMProvider = {
      name: 'mock-gemini',
      generateJSON: (req) => {
        const planData: ReviewPlan = {
          summary: 'Inspect login SQL query construction.',
          riskLevel: 'high',
          tasks: [
            {
              agent: 'security',
              files: ['src/routes/login.ts'],
              priority: 'high',
              rationale: 'Potential SQL injection in query string concatenation.',
            },
          ],
        };
        return Promise.resolve({
          data: req.schema.parse(planData),
          rawText: JSON.stringify(planData),
          usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
          model: 'gemini-2.5-flash',
          attempts: 1,
        });
      },
    };

    const sampleFinding: Finding = {
      file: 'src/routes/login.ts',
      line: 2,
      severity: 'critical',
      category: 'security',
      message: 'SQL injection vulnerability',
      confidence: 0.94,
      evidence: 'String concatenation in SQL query',
      agent: 'security',
    };
    const stubSecurityAgent: Agent = {
      name: 'security',
      run: () => Promise.resolve([sampleFinding]),
    };

    const cleanupSpy = vi.fn(() => Promise.resolve());
    const orchestrator = new ReviewOrchestrator({
      planner: new PlannerAgent({ llm: mockLlm }),
      specialists: { security: stubSecurityAgent },
    });

    await processReviewJob(sampleJob, {
      logger: createLogger({ service: 'worker-test', level: 'silent', pretty: false }),
      store,
      orchestrator,
      fetchDiff: () => Promise.resolve(parsedDiff),
      createWorkspace: () =>
        Promise.resolve({
          workspacePath: process.cwd(),
          cleanup: cleanupSpy,
        }),
    });

    expect(plans).toHaveLength(1);
    expect(cleanupSpy).toHaveBeenCalledTimes(1);
    expect(completedInputs[0]?.totalTokens).toBe(150);
    expect(completedInputs[0]?.findings).toHaveLength(1);
    expect(completedInputs[0]?.severityCounts).toEqual({
      critical: 1,
      high: 0,
      medium: 0,
      low: 0,
      info: 0,
    });
    expect(steps.some((s) => s.agent === 'planner' && s.status === 'completed')).toBe(true);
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
