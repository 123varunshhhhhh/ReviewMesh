import { type ConnectionOptions, Queue } from 'bullmq';
import { z } from 'zod';

export const REVIEW_QUEUE_NAME = 'review-pr';
export const REVIEW_DLQ_NAME = 'review-pr-dlq';

export const ReviewJobPayloadSchema = z.object({
  traceId: z.string().min(1),
  runId: z.string().min(1),
  deliveryId: z.string().min(1),
  installationId: z.number().int().positive(),
  repositoryId: z.string().min(1),
  repoFullName: z.string().min(1),
  owner: z.string().min(1),
  repo: z.string().min(1),
  prNumber: z.number().int().positive(),
  headSha: z.string().min(7),
  baseSha: z.string().min(7),
  headRef: z.string().min(1),
  baseRef: z.string().min(1),
  prTitle: z.string(),
  prAuthor: z.string().min(1),
});

export type ReviewJobPayload = z.infer<typeof ReviewJobPayloadSchema>;

export const ReviewDlqPayloadSchema = z.object({
  traceId: z.string().min(1),
  runId: z.string().min(1),
  jobId: z.string().optional(),
  failedReason: z.string().min(1),
  attemptsMade: z.number().int().nonnegative(),
  failedAt: z.string().min(1),
  originalJob: ReviewJobPayloadSchema,
});

export type ReviewDlqPayload = z.infer<typeof ReviewDlqPayloadSchema>;

export function parseBullMqConnectionOptions(redisUrl: string): ConnectionOptions {
  const parsed = new URL(redisUrl);
  const port = parsed.port ? Number(parsed.port) : 6379;
  const dbPath = parsed.pathname.replace(/^\//, '');
  const db = dbPath ? Number(dbPath) : 0;

  return {
    host: parsed.hostname || 'localhost',
    port: Number.isFinite(port) && port > 0 ? port : 6379,
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    ...(Number.isFinite(db) && db > 0 ? { db } : {}),
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
  };
}

export function buildReviewJobId(repoFullName: string, prNumber: number, headSha: string): string {
  const safeRepo = repoFullName.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${safeRepo}__pr-${prNumber}__${headSha}`;
}

export function createReviewQueue(connection: ConnectionOptions): Queue<ReviewJobPayload> {
  return new Queue<ReviewJobPayload>(REVIEW_QUEUE_NAME, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 2000,
      },
      removeOnComplete: {
        age: 60 * 60 * 24,
        count: 500,
      },
      removeOnFail: {
        age: 60 * 60 * 24 * 7,
      },
    },
  });
}

export function createReviewDlq(connection: ConnectionOptions): Queue<ReviewDlqPayload> {
  return new Queue<ReviewDlqPayload>(REVIEW_DLQ_NAME, {
    connection,
    defaultJobOptions: {
      removeOnFail: false,
      removeOnComplete: false,
    },
  });
}
