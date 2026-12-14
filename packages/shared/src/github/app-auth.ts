import crypto from 'node:crypto';
import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/rest';
import type { GitHubAppCredentials } from '../config/env.js';

export interface AppJwtOptions {
  appId: number;
  privateKey: string;
  nowSeconds?: number;
  ttlSeconds?: number;
}

export interface InstallationTokenResult {
  token: string;
  expiresAt: string;
  installationId: number;
}

export interface GitHubAppMetadata {
  id: number;
  slug: string;
  name: string;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/g, '');
}

/**
 * Generates an RS256 JWT for authenticating directly as the GitHub App.
 * GitHub requires `iat` slightly backdated (60s) to tolerate clock skew and `exp` <= 10 minutes.
 */
export function generateGitHubAppJwt(options: AppJwtOptions): string {
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = Math.min(options.ttlSeconds ?? 540, 600);
  const iat = now - 60;
  const exp = now + ttl;

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(JSON.stringify({ iat, exp, iss: String(options.appId) }));
  const signingInput = `${header}.${payload}`;

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(options.privateKey));

  return `${signingInput}.${signature}`;
}

export interface AuthStrategyFactory {
  createInstallationToken(installationId: number): Promise<InstallationTokenResult>;
  createAppOctokit(): Octokit;
  createInstallationOctokit(installationId: number): Octokit;
}

export class GitHubAppAuthService {
  private readonly credentials: GitHubAppCredentials;
  private readonly strategy: AuthStrategyFactory;

  constructor(credentials: GitHubAppCredentials, strategy?: AuthStrategyFactory) {
    this.credentials = credentials;
    this.strategy = strategy ?? this.createDefaultStrategy(credentials);
  }

  private createDefaultStrategy(credentials: GitHubAppCredentials): AuthStrategyFactory {
    const auth = createAppAuth({
      appId: credentials.appId,
      privateKey: credentials.privateKey,
    });

    return {
      async createInstallationToken(installationId: number): Promise<InstallationTokenResult> {
        const result = await auth({ type: 'installation', installationId });
        return {
          token: result.token,
          expiresAt: result.expiresAt,
          installationId,
        };
      },
      createAppOctokit(): Octokit {
        return new Octokit({
          authStrategy: createAppAuth,
          auth: {
            appId: credentials.appId,
            privateKey: credentials.privateKey,
          },
        });
      },
      createInstallationOctokit(installationId: number): Octokit {
        return new Octokit({
          authStrategy: createAppAuth,
          auth: {
            appId: credentials.appId,
            privateKey: credentials.privateKey,
            installationId,
          },
        });
      },
    };
  }

  public createAppJwt(nowSeconds?: number): string {
    return generateGitHubAppJwt({
      appId: this.credentials.appId,
      privateKey: this.credentials.privateKey,
      ...(nowSeconds !== undefined ? { nowSeconds } : {}),
    });
  }

  public async getInstallationToken(installationId: number): Promise<InstallationTokenResult> {
    if (!Number.isInteger(installationId) || installationId <= 0) {
      throw new Error(`Invalid GitHub installationId: ${installationId}`);
    }
    return this.strategy.createInstallationToken(installationId);
  }

  public getAppOctokit(): Octokit {
    return this.strategy.createAppOctokit();
  }

  public getInstallationOctokit(installationId: number): Octokit {
    if (!Number.isInteger(installationId) || installationId <= 0) {
      throw new Error(`Invalid GitHub installationId: ${installationId}`);
    }
    return this.strategy.createInstallationOctokit(installationId);
  }

  public async verifyAppConnection(): Promise<GitHubAppMetadata> {
    const octokit = this.getAppOctokit();
    const { data } = await octokit.rest.apps.getAuthenticated();
    if (!data) {
      throw new Error('GitHub API returned empty app metadata');
    }
    return {
      id: data.id,
      slug: data.slug ?? 'unknown',
      name: data.name,
    };
  }
}
