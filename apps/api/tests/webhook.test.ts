import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createLogger, type ReviewJobPayload } from '@reviewmesh/shared';
import { buildApp } from '../src/app.js';
import type { IdempotencyStore } from '../src/services/idempotency.js';
import type { WebhookPersistence } from '../src/services/review-run-store.js';

const WEBHOOK_SECRET = 'super-secret-webhook-key';

function signBody(body: string, secret = WEBHOOK_SECRET): string {
  const digest = crypto.createHmac('sha256', secret).update(body).digest('hex');
  return `sha256=${digest}`;
}

function makePullRequestPayload(overrides?: {
  action?: string;
  sha?: string;
  prNumber?: number;
}): string {
  const prNumber = overrides?.prNumber ?? 12;
  const sha = overrides?.sha ?? 'abc1234567890';
  return JSON.stringify({
    action: overrides?.action ?? 'opened',
    number: prNumber,
    installation: { id: 888 },
    repository: {
      id: 4001,
      name: 'demo-repo',
      full_name: 'octocat/demo-repo',
      default_branch: 'main',
      owner: { login: 'octocat' },
    },
    pull_request: {
      id: 9001,
      number: prNumber,
      title: 'Fix auth middleware',
      state: 'open',
      html_url: `https://github.com/octocat/demo-repo/pull/${prNumber}`,
      user: { login: 'octocat' },
      head: { ref: 'feat/auth', sha },
      base: { ref: 'main', sha: '0000000000000' },
    },
  });
}

function createMemoryIdempotencyStore(): IdempotencyStore {
  const deliveries = new Set<string>();
  const commits = new Map<string, string>();
  return {
    claimDelivery: (id) => {
      if (deliveries.has(id)) return Promise.resolve(false);
      deliveries.add(id);
      return Promise.resolve(true);
    },
    releaseDelivery: (id) => {
      deliveries.delete(id);
      return Promise.resolve();
    },
    claimCommitReview: (key, traceId) => {
      if (commits.has(key)) return Promise.resolve(false);
      commits.set(key, traceId);
      return Promise.resolve(true);
    },
    releaseCommitReview: (key) => {
      commits.delete(key);
      return Promise.resolve();
    },
  };
}

function createTestApp(overrides?: {
  persistence?: WebhookPersistence;
  stagingPullRequest?: string;
}) {
  const enqueuedJobs: ReviewJobPayload[] = [];
  const defaultPersistence: WebhookPersistence = {
    upsertRepositoryAndPr: vi.fn(() =>
      Promise.resolve({ repositoryId: 'repo-mongo-1', pullRequestId: 'pr-mongo-1' }),
    ),
    createReviewRunIfNewCommit: vi.fn(() =>
      Promise.resolve({ created: true as const, runId: 'run-mongo-1' }),
    ),
    markRunFailed: vi.fn(() => Promise.resolve()),
  };

  const app = buildApp({
    logger: createLogger({ service: 'reviewmesh-api-test', level: 'silent', pretty: false }),
    healthProbes: {
      checkMongo: () => Promise.resolve(true),
      checkRedis: () => Promise.resolve(true),
    },
    webhookDeps: {
      webhookSecret: WEBHOOK_SECRET,
      stagingPullRequest: overrides?.stagingPullRequest,
      idempotency: createMemoryIdempotencyStore(),
      persistence: overrides?.persistence ?? defaultPersistence,
      enqueueReviewJob: (job) => {
        enqueuedJobs.push(job);
        return Promise.resolve();
      },
    },
  });

  return { app, enqueuedJobs };
}

describe('POST /webhooks/github', () => {
  it('rejects requests with missing or invalid signature with 401', async () => {
    const { app, enqueuedJobs } = createTestApp();
    const payload = makePullRequestPayload();

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'del-bad-sig',
        'x-hub-signature-256':
          'sha256=0000000000000000000000000000000000000000000000000000000000000000',
      },
      payload,
    });

    expect(response.statusCode).toBe(401);
    expect(enqueuedJobs).toHaveLength(0);
    await app.close();
  });

  it('queues only the selected pull request in staging', async () => {
    const { app, enqueuedJobs } = createTestApp({ stagingPullRequest: 'octocat/demo-repo#12' });
    try {
      for (const prNumber of [13, 12]) {
        const payload = makePullRequestPayload({ prNumber });
        const response = await app.inject({
          method: 'POST',
          url: '/webhooks/github',
          headers: {
            'content-type': 'application/json',
            'x-github-event': 'pull_request',
            'x-github-delivery': `staging-${prNumber}`,
            'x-hub-signature-256': signBody(payload),
          },
          payload,
        });
        expect(response.statusCode).toBe(200);
        expect(response.json<{ status: string }>().status).toBe(
          prNumber === 12 ? 'queued' : 'ignored',
        );
      }
      expect(enqueuedJobs.map((job) => job.prNumber)).toEqual([12]);
    } finally {
      await app.close();
    }
  });

  it('ignores non-reviewable actions immediately with 200', async () => {
    const { app, enqueuedJobs } = createTestApp();
    const payload = makePullRequestPayload({ action: 'closed' });

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'del-closed-1',
        'x-hub-signature-256': signBody(payload),
      },
      payload,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<{ status: string }>().status).toBe('ignored');
    expect(enqueuedJobs).toHaveLength(0);
    await app.close();
  });

  it('enqueues review job once and drops duplicate deliveries and duplicate PR commits', async () => {
    const { app, enqueuedJobs } = createTestApp();
    const payload = makePullRequestPayload({ sha: 'deadbeef1234567' });

    // 1. Initial valid PR webhook
    const first = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'del-100',
        'x-hub-signature-256': signBody(payload),
      },
      payload,
    });

    expect(first.statusCode).toBe(200);
    const firstJson = first.json<{ status: string; traceId: string; runId: string }>();
    expect(firstJson.status).toBe('queued');
    expect(firstJson.runId).toBe('run-mongo-1');
    expect(firstJson.traceId).toBeTruthy();
    expect(enqueuedJobs).toHaveLength(1);
    expect(enqueuedJobs[0]?.headSha).toBe('deadbeef1234567');

    // 2. Same delivery ID replayed
    const duplicateDelivery = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'del-100',
        'x-hub-signature-256': signBody(payload),
      },
      payload,
    });
    expect(duplicateDelivery.statusCode).toBe(200);
    expect(duplicateDelivery.json<{ status: string }>().status).toBe('duplicate_delivery');
    expect(enqueuedJobs).toHaveLength(1);

    // 3. New delivery ID (e.g. reopened PR) with the SAME head SHA
    const duplicateCommit = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'del-101',
        'x-hub-signature-256': signBody(payload),
      },
      payload,
    });
    expect(duplicateCommit.statusCode).toBe(200);
    expect(duplicateCommit.json<{ status: string }>().status).toBe('duplicate_commit');
    expect(enqueuedJobs).toHaveLength(1);

    await app.close();
  });

  it('respects MongoDB commit uniqueness fallback when Redis cache misses', async () => {
    const { app, enqueuedJobs } = createTestApp({
      persistence: {
        upsertRepositoryAndPr: () =>
          Promise.resolve({ repositoryId: 'repo-1', pullRequestId: 'pr-1' }),
        createReviewRunIfNewCommit: () =>
          Promise.resolve({ created: false, existingRunId: 'existing-run-99' }),
        markRunFailed: () => Promise.resolve(),
      },
    });

    const payload = makePullRequestPayload({ sha: 'cachedmiss1234' });
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'del-mongo-dedupe',
        'x-hub-signature-256': signBody(payload),
      },
      payload,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'duplicate_commit',
      existingRunId: 'existing-run-99',
    });
    expect(enqueuedJobs).toHaveLength(0);
    await app.close();
  });
});
