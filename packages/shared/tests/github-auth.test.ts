import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Octokit } from '@octokit/rest';
import { GitHubAppAuthService, generateGitHubAppJwt } from '../src/github/app-auth.js';

function createEphemeralRsaPair(): { publicKey: string; privateKey: string } {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

describe('GitHubAppAuthService', () => {
  it('generates a valid RS256 GitHub App JWT verifiable with the public key', () => {
    const { publicKey, privateKey } = createEphemeralRsaPair();
    const fixedNow = 1_750_000_000;

    const jwt = generateGitHubAppJwt({
      appId: 98765,
      privateKey,
      nowSeconds: fixedNow,
    });

    const segments = jwt.split('.');
    expect(segments).toHaveLength(3);

    const [headerB64, payloadB64, signatureB64] = segments as [string, string, string];
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg: string;
      typ: string;
    };
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      iat: number;
      exp: number;
      iss: string;
    };

    expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(payload).toEqual({
      iat: fixedNow - 60,
      exp: fixedNow + 540,
      iss: '98765',
    });

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    expect(verifier.verify(publicKey, signatureB64, 'base64url')).toBe(true);
  });

  it('exchanges for an installation token and verifies app connection via strategy', async () => {
    const { privateKey } = createEphemeralRsaPair();
    const createInstallationToken = vi.fn((installationId: number) =>
      Promise.resolve({
        token: `ghs_test_${installationId}`,
        expiresAt: '2026-12-14T16:00:00Z',
        installationId,
      }),
    );
    const fakeOctokit = {
      rest: {
        apps: {
          getAuthenticated: vi.fn(() =>
            Promise.resolve({
              data: { id: 101, slug: 'reviewmesh-local', name: 'ReviewMesh Local' },
            }),
          ),
        },
      },
    } as unknown as Octokit;

    const service = new GitHubAppAuthService(
      { appId: 101, privateKey },
      {
        createInstallationToken,
        createAppOctokit: () => fakeOctokit,
        createInstallationOctokit: () => fakeOctokit,
      },
    );

    const tokenResult = await service.getInstallationToken(555);
    expect(tokenResult).toEqual({
      token: 'ghs_test_555',
      expiresAt: '2026-12-14T16:00:00Z',
      installationId: 555,
    });
    expect(createInstallationToken).toHaveBeenCalledWith(555);

    const appMeta = await service.verifyAppConnection();
    expect(appMeta).toEqual({
      id: 101,
      slug: 'reviewmesh-local',
      name: 'ReviewMesh Local',
    });
  });

  it('rejects non-positive or non-integer installation IDs', async () => {
    const { privateKey } = createEphemeralRsaPair();
    const service = new GitHubAppAuthService({ appId: 101, privateKey });

    await expect(service.getInstallationToken(0)).rejects.toThrow('Invalid GitHub installationId');
    await expect(service.getInstallationToken(-5)).rejects.toThrow('Invalid GitHub installationId');
    await expect(service.getInstallationToken(1.25)).rejects.toThrow(
      'Invalid GitHub installationId',
    );
  });
});
