import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import Fastify, { type FastifyInstance, type RawServerDefault } from 'fastify';
import { createLogger, type Logger } from '@reviewmesh/shared';
import { type HealthProbeDeps, registerHealthRoutes } from './routes/health.js';

export type AppFastifyInstance = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  Logger
>;

export interface BuildAppOptions {
  logger?: Logger;
  healthProbes: HealthProbeDeps;
}

export function buildApp(options: BuildAppOptions): AppFastifyInstance {
  const logger = options.logger ?? createLogger({ service: 'reviewmesh-api' });

  const app = Fastify({
    loggerInstance: logger,
    genReqId: () => crypto.randomUUID(),
  });

  app.addHook('onRequest', (request, reply, done) => {
    reply.header('x-request-id', request.id);
    done();
  });

  registerHealthRoutes(app, options.healthProbes);

  return app;
}
