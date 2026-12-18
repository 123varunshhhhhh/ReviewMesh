import { describe, expect, it } from 'vitest';
import { createLogger } from '@reviewmesh/shared';
import { buildApp } from '../src/app.js';

describe('workspace access', () => {
  it('requires a session on repository, findings, and analytics routes', async () => {
    const app = buildApp({
      logger: createLogger({ service: 'reviewmesh-api-test', level: 'silent', pretty: false }),
      healthProbes: {
        checkMongo: () => Promise.resolve(true),
        checkRedis: () => Promise.resolve(true),
      },
    });
    try {
      for (const url of ['/api/repos', '/api/findings', '/api/analytics']) {
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode, url).toBe(401);
      }
    } finally {
      await app.close();
    }
  });
});
