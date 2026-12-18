import crypto from 'node:crypto';
import type { FastifyBaseLogger, FastifyInstance, RawServerDefault } from 'fastify';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  PullRequestWebhookPayloadSchema,
  REVIEWABLE_PR_ACTIONS,
  type ReviewJobPayload,
} from '@reviewmesh/shared';
import { buildCommitIdempotencyKey, type IdempotencyStore } from '../services/idempotency.js';
import type { WebhookPersistence } from '../services/review-run-store.js';
import { verifyGitHubWebhookSignature } from '../services/webhook-verifier.js';

export interface WebhookRouteDeps {
  webhookSecret?: string | undefined;
  stagingPullRequest?: string | undefined;
  idempotency: IdempotencyStore;
  persistence: WebhookPersistence;
  enqueueReviewJob: (payload: ReviewJobPayload) => Promise<void>;
}

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = headers[name];
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

export function registerWebhookRoutes<TLogger extends FastifyBaseLogger>(
  app: FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, TLogger>,
  deps: WebhookRouteDeps,
): void {
  app.post('/webhooks/github', async (request, reply) => {
    if (!deps.webhookSecret) {
      return reply.code(503).send({ error: 'GITHUB_WEBHOOK_SECRET is not configured' });
    }

    const rawBody = request.rawBody;
    if (!rawBody) {
      return reply.code(400).send({ error: 'Missing raw request payload' });
    }

    const signatureHeader = readHeader(request.headers, 'x-hub-signature-256');
    const isValidSig = verifyGitHubWebhookSignature({
      rawBody,
      signatureHeader,
      secret: deps.webhookSecret,
    });
    if (!isValidSig) {
      request.log.warn('Rejected GitHub webhook with invalid or missing signature');
      return reply.code(401).send({ error: 'Invalid webhook signature' });
    }

    const event = readHeader(request.headers, 'x-github-event');
    const deliveryId = readHeader(request.headers, 'x-github-delivery');
    if (!event || !deliveryId) {
      return reply.code(400).send({ error: 'Missing required GitHub webhook headers' });
    }

    if (event === 'ping') {
      return reply.code(200).send({ status: 'ok', event: 'ping', deliveryId });
    }

    if (event !== 'pull_request') {
      return reply.code(200).send({ status: 'ignored', reason: 'unsupported_event', event });
    }

    const parsedPayload = PullRequestWebhookPayloadSchema.safeParse(request.body);
    if (!parsedPayload.success) {
      return reply.code(400).send({
        error: 'Invalid pull_request webhook payload',
        issues: parsedPayload.error.issues,
      });
    }

    const payload = parsedPayload.data;
    const pullRequest = `${payload.repository.full_name}#${payload.pull_request.number}`;
    if (deps.stagingPullRequest && pullRequest !== deps.stagingPullRequest) {
      return reply.code(200).send({ status: 'ignored', reason: 'outside_staging_scope' });
    }

    if (!REVIEWABLE_PR_ACTIONS.has(payload.action)) {
      return reply.code(200).send({
        status: 'ignored',
        reason: 'non_reviewable_action',
        action: payload.action,
      });
    }

    const installationId = payload.installation?.id;
    if (!installationId) {
      return reply.code(400).send({ error: 'Missing GitHub App installation id on webhook' });
    }

    const claimedDelivery = await deps.idempotency.claimDelivery(deliveryId);
    if (!claimedDelivery) {
      request.log.info({ deliveryId }, 'Ignoring duplicate GitHub webhook delivery');
      return reply.code(200).send({ status: 'duplicate_delivery', deliveryId });
    }

    const commitKey = buildCommitIdempotencyKey(
      payload.repository.full_name,
      payload.pull_request.number,
      payload.pull_request.head.sha,
    );
    const traceId = crypto.randomUUID();
    const tracedLog = request.log.child({ traceId });

    const claimedCommit = await deps.idempotency.claimCommitReview(commitKey, traceId);
    if (!claimedCommit) {
      tracedLog.info(
        {
          repo: payload.repository.full_name,
          prNumber: payload.pull_request.number,
          headSha: payload.pull_request.head.sha,
        },
        'Skipping review: commit already queued or reviewed',
      );
      return reply.code(200).send({
        status: 'duplicate_commit',
        prNumber: payload.pull_request.number,
        headSha: payload.pull_request.head.sha,
      });
    }

    let createdRunId: string | undefined;
    try {
      const { repositoryId, pullRequestId } = await deps.persistence.upsertRepositoryAndPr(
        payload,
        installationId,
      );

      const runResult = await deps.persistence.createReviewRunIfNewCommit({
        traceId,
        repositoryId,
        pullRequestId,
        prNumber: payload.pull_request.number,
        headSha: payload.pull_request.head.sha,
        deliveryId,
      });

      if (!runResult.created) {
        tracedLog.info(
          { existingRunId: runResult.existingRunId, headSha: payload.pull_request.head.sha },
          'Skipping review: MongoDB unique commit index matched existing ReviewRun',
        );
        return await reply.code(200).send({
          status: 'duplicate_commit',
          existingRunId: runResult.existingRunId,
          headSha: payload.pull_request.head.sha,
        });
      }

      createdRunId = runResult.runId;

      await deps.enqueueReviewJob({
        traceId,
        runId: createdRunId,
        deliveryId,
        installationId,
        repositoryId,
        repoFullName: payload.repository.full_name,
        owner: payload.repository.owner.login,
        repo: payload.repository.name,
        prNumber: payload.pull_request.number,
        headSha: payload.pull_request.head.sha,
        baseSha: payload.pull_request.base.sha,
        headRef: payload.pull_request.head.ref,
        baseRef: payload.pull_request.base.ref,
        prTitle: payload.pull_request.title,
        prAuthor: payload.pull_request.user.login,
      });

      tracedLog.info(
        {
          runId: createdRunId,
          deliveryId,
          repo: payload.repository.full_name,
          prNumber: payload.pull_request.number,
          headSha: payload.pull_request.head.sha,
        },
        'Enqueued PR review job',
      );

      return await reply.code(200).send({
        status: 'queued',
        traceId,
        runId: createdRunId,
        deliveryId,
        prNumber: payload.pull_request.number,
        headSha: payload.pull_request.head.sha,
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      if (createdRunId) {
        await deps.persistence.markRunFailed(createdRunId, errorMessage).catch(() => undefined);
      }
      await Promise.allSettled([
        deps.idempotency.releaseCommitReview(commitKey),
        deps.idempotency.releaseDelivery(deliveryId),
      ]);
      tracedLog.error({ err: errorMessage, deliveryId }, 'Failed to ingest PR webhook');
      return reply.code(500).send({ error: 'Failed to enqueue review job' });
    }
  });
}
