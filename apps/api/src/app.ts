import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import Fastify, {
  type FastifyInstance,
  type FastifyTypeProvider,
  type RawServerDefault,
} from 'fastify';
import cors from '@fastify/cors';
import { createLogger, type Logger, SessionModel, UserModel } from '@reviewmesh/shared';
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
  void app.register<RawServerDefault, FastifyTypeProvider, Logger>((workspace, _options, done) => {
    workspace.addHook('preHandler', async (request, reply) => {
      const authorization = request.headers.authorization;
      const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
      if (!token) {
        return reply.code(401).send({ error: 'Sign in to access the review workspace' });
      }

      const session = await SessionModel.findOne({ token, expiresAt: { $gt: new Date() } })
        .select('userId')
        .lean();
      if (!session) {
        return reply.code(401).send({ error: 'Invalid or expired session' });
      }

      const allowedUsers = process.env.REVIEWMESH_ALLOWED_GITHUB_USERS?.split(',')
        .map((username) => username.trim().toLowerCase())
        .filter(Boolean);
      if (allowedUsers?.length) {
        const user = await UserModel.findById(session.userId).select('username').lean();
        if (!user || !allowedUsers.includes(user.username.toLowerCase())) {
          return reply.code(403).send({ error: 'Your GitHub account is outside this workspace' });
        }
      }
    });

    registerRepoRoutes(workspace);
    if (options.runDeps) registerRunRoutes(workspace, options.runDeps);
    registerFindingRoutes(workspace);
    registerAnalyticsRoutes(workspace);
    done();
  });

  return app;
}
