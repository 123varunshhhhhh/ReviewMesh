import type { Redis } from 'ioredis';

export interface IdempotencyStore {
  claimDelivery(deliveryId: string, ttlSeconds?: number): Promise<boolean>;
  releaseDelivery(deliveryId: string): Promise<void>;
  claimCommitReview(commitKey: string, traceId: string, ttlSeconds?: number): Promise<boolean>;
  releaseCommitReview(commitKey: string): Promise<void>;
}

const DEFAULT_DELIVERY_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const DEFAULT_COMMIT_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

export function buildCommitIdempotencyKey(
  repoFullName: string,
  prNumber: number,
  headSha: string,
): string {
  return `reviewmesh:pr-commit:${repoFullName}:${prNumber}:${headSha}`;
}

export function buildDeliveryIdempotencyKey(deliveryId: string): string {
  return `reviewmesh:delivery:${deliveryId}`;
}

export class RedisIdempotencyStore implements IdempotencyStore {
  private readonly redis: Redis;

  constructor(redis: Redis) {
    this.redis = redis;
  }

  public async claimDelivery(
    deliveryId: string,
    ttlSeconds = DEFAULT_DELIVERY_TTL_SECONDS,
  ): Promise<boolean> {
    const key = buildDeliveryIdempotencyKey(deliveryId);
    const result = await this.redis.set(key, '1', 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }

  public async releaseDelivery(deliveryId: string): Promise<void> {
    await this.redis.del(buildDeliveryIdempotencyKey(deliveryId));
  }

  public async claimCommitReview(
    commitKey: string,
    traceId: string,
    ttlSeconds = DEFAULT_COMMIT_TTL_SECONDS,
  ): Promise<boolean> {
    const result = await this.redis.set(commitKey, traceId, 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }

  public async releaseCommitReview(commitKey: string): Promise<void> {
    await this.redis.del(commitKey);
  }
}
