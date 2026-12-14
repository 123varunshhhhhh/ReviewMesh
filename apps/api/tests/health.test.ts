import { describe, expect, it } from 'vitest';
import { createLogger } from '@reviewmesh/shared';
import { buildApp } from '../src/app.js';

describe('GET /health', () => {
  it('returns 200 OK when MongoDB and Redis probes pass', async () => {
    const app = buildApp({
      logger: createLogger({ service: 'reviewmesh-api-test', level: 'silent', pretty: false }),
      healthProbes: {
        checkMongo: () => Promise.resolve(true),
        checkRedis: () => Promise.resolve(true),
      },
    });

    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json<{
      status: string;
      service: string;
      services: { mongo: string; redis: string };
    }>();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('reviewmesh-api');
    expect(body.services).toEqual({ mongo: 'up', redis: 'up' });

    await app.close();
  });

  it('returns 503 degraded when either dependency is down', async () => {
    const app = buildApp({
      logger: createLogger({ service: 'reviewmesh-api-test', level: 'silent', pretty: false }),
      healthProbes: {
        checkMongo: () => Promise.resolve(true),
        checkRedis: () => Promise.resolve(false),
      },
    });

    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(503);
    const body = response.json<{
      status: string;
      services: { mongo: string; redis: string };
    }>();
    expect(body.status).toBe('degraded');
    expect(body.services).toEqual({ mongo: 'up', redis: 'down' });

    await app.close();
  });
});
