import type { FastifyBaseLogger, FastifyInstance, RawServerDefault } from 'fastify';
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface HealthProbeDeps {
  checkMongo: () => Promise<boolean>;
  checkRedis: () => Promise<boolean>;
}

async function runProbeWithTimeout(
  probe: () => Promise<boolean>,
  timeoutMs = 1500,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      probe().catch(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => {
          resolve(false);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function registerHealthRoutes<TLogger extends FastifyBaseLogger>(
  app: FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, TLogger>,
  deps: HealthProbeDeps,
): void {
  app.get('/health', async (_request, reply) => {
    const [mongoUp, redisUp] = await Promise.all([
      runProbeWithTimeout(deps.checkMongo),
      runProbeWithTimeout(deps.checkRedis),
    ]);

    const healthy = mongoUp && redisUp;
    const statusCode = healthy ? 200 : 503;

    return reply.code(statusCode).send({
      status: healthy ? 'ok' : 'degraded',
      service: 'reviewmesh-api',
      services: {
        mongo: mongoUp ? 'up' : 'down',
        redis: redisUp ? 'up' : 'down',
      },
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });
}
