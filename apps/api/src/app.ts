import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import Fastify, { type FastifyInstance, type RawServerDefault } from 'fastify';
import cors from '@fastify/cors';
import { createLogger, type Logger } from '@reviewmesh/shared';
import { type HealthProbeDeps, registerHealthRoutes } from './routes/health.js';
import { registerWebhookRoutes, type WebhookRouteDeps } from './routes/webhooks.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerRepoRoutes } from './routes/repos.js';
import { registerRunRoutes, type RunRouteDeps } from './routes/runs.js';
import { registerFindingRoutes } from './routes/findings.js';
import { registerAnalyticsRoutes } from './routes/analytics.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

export type AppFastifyInstance = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  Logger
>;

export interface BuildAppOptions {
  logger?: Logger | undefined;
  healthProbes: HealthProbeDeps;
  webhookDeps?: WebhookRouteDeps | undefined;
  runDeps?: RunRouteDeps | undefined;
}

export function buildApp(options: BuildAppOptions): AppFastifyInstance {
  const logger = options.logger ?? createLogger({ service: 'reviewmesh-api' });

  const app = Fastify({
    loggerInstance: logger,
    genReqId: () => crypto.randomUUID(),
  });

  // CORS for frontend
  void app.register(cors, {
    origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    credentials: true,
  });

  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, body, done) => {
    const rawBuf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
    request.rawBody = rawBuf;
    if (rawBuf.length === 0) {
      done(null, {});
      return;
    }
    try {
      const parsed: unknown = JSON.parse(rawBuf.toString('utf8'));
      done(null, parsed);
    } catch (err) {
      done(err instanceof Error ? err : new Error('Invalid JSON payload'));
    }
  });

  app.addHook('onRequest', (request, reply, done) => {
    reply.header('x-request-id', request.id);
    done();
  });

  // Register routes
  registerHealthRoutes(app, options.healthProbes);
  if (options.webhookDeps) {
    registerWebhookRoutes(app, options.webhookDeps);
  }
  
  // API routes
  registerAuthRoutes(app);
  registerRepoRoutes(app);
  if (options.runDeps) {
    registerRunRoutes(app, options.runDeps);
  }
  registerFindingRoutes(app);
  registerAnalyticsRoutes(app);

  return app;
}
