import { describe, expect, it } from 'vitest';
import {
  buildReviewJobId,
  parseBullMqConnectionOptions,
  ReviewJobPayloadSchema,
} from '../src/queue/review-queue.js';
import { FindingSchema } from '../src/types/finding.js';
import { ReviewRunModel } from '../src/db/models/review-run.model.js';

describe('queue & schema contracts', () => {
  it('parses redis and rediss URLs into BullMQ connection options', () => {
    expect(parseBullMqConnectionOptions('redis://:secret@redis.internal:6380/2')).toEqual({
      host: 'redis.internal',
      port: 6380,
      password: 'secret',
      db: 2,
      maxRetriesPerRequest: null,
    });

    expect(parseBullMqConnectionOptions('rediss://user1:pw@my-redis.upstash.io:6379')).toEqual({
      host: 'my-redis.upstash.io',
      port: 6379,
      username: 'user1',
      password: 'pw',
      tls: {},
      maxRetriesPerRequest: null,
    });
  });

  it('builds deterministic colon-free BullMQ job IDs and validates job payloads', () => {
    const jobId = buildReviewJobId('octocat/hello-world', 42, 'abc1234def');
    expect(jobId).toBe('octocat_hello-world__pr-42__abc1234def');
    expect(jobId).not.toContain(':');

    const payload = ReviewJobPayloadSchema.parse({
      traceId: 'trace-1',
      runId: 'run-1',
      deliveryId: 'del-1',
      installationId: 77,
      repositoryId: 'repo-1',
      repoFullName: 'octocat/hello-world',
      owner: 'octocat',
      repo: 'hello-world',
      prNumber: 42,
      headSha: 'abc1234def',
      baseSha: '000111222',
      headRef: 'feat/login',
      baseRef: 'main',
      prTitle: 'Add login',
      prAuthor: 'octocat',
    });
    expect(payload.prNumber).toBe(42);
  });

  it('validates canonical Finding interface fields and enforces unique PR commit index on ReviewRun', () => {
    const finding = FindingSchema.parse({
      file: 'src/auth.ts',
      line: 14,
      severity: 'critical',
      category: 'security',
      message: 'SQL injection via unsanitized query concatenation',
      confidence: 0.95,
      evidence: 'db.query("SELECT * FROM users WHERE id=" + id)',
      suggestedFix: 'Use parameterized query placeholders.',
    });
    expect(finding.confidence).toBe(0.95);

    const indexes = ReviewRunModel.schema.indexes();
    const hasUniqueCommitIndex = indexes.some(([fields, opts]) => {
      const f = fields as Record<string, number>;
      return (
        f['repositoryId'] === 1 && f['prNumber'] === 1 && f['headSha'] === 1 && opts.unique === true
      );
    });
    expect(hasUniqueCommitIndex).toBe(true);
  });
});
