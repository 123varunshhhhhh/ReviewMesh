import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ConfigValidationError,
  normalizePrivateKeyPem,
  parseEnv,
  requireGitHubAppCredentials,
} from '../src/config/env.js';

describe('env config', () => {
  it('parses sensible defaults from an empty environment', () => {
    const env = parseEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(4000);
    expect(env.MONGODB_URI).toBe('mongodb://localhost:27017/reviewmesh');
    expect(env.REDIS_URL).toBe('redis://localhost:6379');
    expect(env.AGENT_MAX_STEPS).toBe(6);
  });

  it('unescapes literal \\n in PEM private keys and parses numeric fields', () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const escaped = privateKey.replace(/\n/g, '\\n');

    const env = parseEnv({
      PORT: '5050',
      GITHUB_APP_ID: '123456',
      GITHUB_PRIVATE_KEY: escaped,
    });

    expect(env.PORT).toBe(5050);
    expect(env.GITHUB_APP_ID).toBe(123456);
    expect(env.GITHUB_PRIVATE_KEY).toBe(normalizePrivateKeyPem(escaped));
    expect(env.GITHUB_PRIVATE_KEY).toContain('\n');
  });

  it('throws ConfigValidationError for invalid port or PEM format', () => {
    expect(() => parseEnv({ PORT: '99999' })).toThrow(ConfigValidationError);
    expect(() => parseEnv({ GITHUB_PRIVATE_KEY: 'not-a-valid-pem' })).toThrow(
      ConfigValidationError,
    );
  });

  it('requires GitHub App credentials only when explicitly requested', () => {
    const envWithoutCreds = parseEnv({});
    expect(() => requireGitHubAppCredentials(envWithoutCreds)).toThrow(ConfigValidationError);

    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const envWithCreds = parseEnv({
      GITHUB_APP_ID: '42',
      GITHUB_PRIVATE_KEY: privateKey,
    });
    expect(requireGitHubAppCredentials(envWithCreds)).toEqual({
      appId: 42,
      privateKey: privateKey.trim(),
    });
  });
});
