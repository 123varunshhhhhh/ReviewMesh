import { Redis } from 'ioredis';
import mongoose from 'mongoose';
import {
  buildReviewJobId,
  createLogger,
  createReviewQueue,
  loadEnv,
  parseBullMqConnectionOptions,
  REVIEW_QUEUE_NAME,
} from '@reviewmesh/shared';
import { buildApp } from './app.js';
import { RedisIdempotencyStore } from './services/idempotency.js';
import { MongoWebhookPersistence } from './services/review-run-store.js';

async function start(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger({ service: 'reviewmesh-api', level: env.LOG_LEVEL });

  const redis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    lazyConnect: true,
    enableOfflineQueue: false,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });

  let lastRedisWarnAt = 0;
  redis.on('error', (err) => {
    const now = Date.now();
    if (now - lastRedisWarnAt > 5000) {
      lastRedisWarnAt = now;
      logger.warn({ err: err.message || err.name }, 'Redis connection warning');
    }
  });

  const bullConnection = parseBullMqConnectionOptions(env.REDIS_URL);
  const reviewQueue = createReviewQueue(bullConnection);
  reviewQueue.on('error', (err) => {
    logger.warn({ err: err.message || err.name }, 'BullMQ queue warning');
  });

  const app = buildApp({
    logger,
    healthProbes: {
      checkMongo: async () => {
        if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) {
          return false;
        }
        const db = mongoose.connection.db;
        if (!db) {
          return false;
        }
        await db.admin().ping();
        return true;
      },
      checkRedis: async () => {
        if (redis.status !== 'ready') {
          return false;
        }
        await redis.ping();
        return true;
      },
    },
    webhookDeps: {
      webhookSecret: env.GITHUB_WEBHOOK_SECRET,
      idempotency: new RedisIdempotencyStore(redis),
      persistence: new MongoWebhookPersistence(),
      enqueueReviewJob: async (payload) => {
        await reviewQueue.add(REVIEW_QUEUE_NAME, payload, {
          jobId: buildReviewJobId(payload.repoFullName, payload.prNumber, payload.headSha),
        });
      },
    },
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down API server');
    await app.close();
    await Promise.allSettled([reviewQueue.close(), mongoose.disconnect(), redis.quit()]);
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await app.listen({ port: env.PORT, host: '0.0.0.0' });
  logger.info({ port: env.PORT }, 'ReviewMesh API listening');

  void redis
    .connect()
    .then(() => {
      logger.info('Connected to Redis');
    })
    .catch((err: unknown) => {
      logger.warn(
        { err: err instanceof Error ? err.message || err.name : String(err) },
        'Initial Redis connect failed; /health will report degraded until reachable',
      );
    });

  void mongoose
    .connect(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 3000,
      connectTimeoutMS: 2000,
    })
    .then(() => {
      logger.info('Connected to MongoDB');
    })
    .catch((err: unknown) => {
      logger.warn(
        { err: err instanceof Error ? err.message || err.name : String(err) },
        'Initial MongoDB connect failed; /health will report degraded until reachable',
      );
    });
}

start().catch((err: unknown) => {
  console.error('Fatal API startup error:', err);
  process.exit(1);
});
