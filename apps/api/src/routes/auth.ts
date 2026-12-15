import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { UserModel, SessionModel } from '@reviewmesh/shared';
import type { AppFastifyInstance } from '../app.js';

const SESSION_EXPIRY_DAYS = 30;

interface GitHubTokenResponse {
  access_token: string;
  token_type: string;
  scope: string;
  refresh_token?: string;
}

interface GitHubUser {
  id: number;
  login: string;
  email?: string;
  avatar_url: string;
}

async function exchangeCodeForToken(code: string): Promise<GitHubTokenResponse> {
  // Read env at request time (not at import time) so values are always loaded
  const clientId = process.env.GITHUB_CLIENT_ID ?? '';
  const clientSecret = process.env.GITHUB_CLIENT_SECRET ?? '';
  const redirectUri = process.env.GITHUB_REDIRECT_URI ?? 'http://localhost:5173/auth/callback';

  // Temporary debug line: expect idLen: 20, secretLen: 40. Remove once login works.
  console.log('OAuth env check:', { idLen: clientId.length, secretLen: clientSecret.length });

  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
  });

  const data = (await response.json()) as GitHubTokenResponse & { error?: string; error_description?: string };

  // GitHub returns 200 even on errors, check for error field
  if (!response.ok || data.error) {
    const errorMsg = data.error_description || data.error || response.statusText;
    console.error('GitHub OAuth Error Response:', JSON.stringify(data, null, 2));
    throw new Error(`GitHub token exchange failed: ${errorMsg}`);
  }

  return data;
}

async function fetchGitHubUser(accessToken: string): Promise<GitHubUser> {
  const response = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github.v3+json',
    },
  });

  if (!response.ok) {
    throw new Error(`GitHub user fetch failed: ${response.statusText}`);
  }

  return (await response.json()) as GitHubUser;
}

export function registerAuthRoutes(app: AppFastifyInstance): void {
  // Exchange GitHub code for access token and create session
  app.post<{ Body: { code: string } }>('/api/auth/github', async (request, reply) => {
    const { code } = request.body;

    if (!code) {
      void reply.code(400).send({ error: 'Missing code parameter' });
      return;
    }

    try {
      const tokenData = await exchangeCodeForToken(code);
      const githubUser = await fetchGitHubUser(tokenData.access_token);

      // Upsert user
      const user = await UserModel.findOneAndUpdate(
        { githubId: githubUser.id },
        {
          $set: {
            username: githubUser.login,
            email: githubUser.email,
            avatarUrl: githubUser.avatar_url,
            accessToken: tokenData.access_token,
            refreshToken: tokenData.refresh_token,
            lastLoginAt: new Date(),
          },
        },
        { upsert: true, new: true },
      );

      // Create session
      const sessionToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + SESSION_EXPIRY_DAYS * 24 * 60 * 60 * 1000);

      await SessionModel.create({
        userId: user._id,
        token: sessionToken,
        expiresAt,
      });

      void reply.send({
        token: sessionToken,
        user: {
          id: user._id.toString(),
          githubId: user.githubId,
          username: user.username,
          email: user.email,
          avatarUrl: user.avatarUrl,
        },
      });
    } catch (error) {
      request.log.error({ err: error }, 'GitHub OAuth error');
      void reply.code(500).send({ error: 'Authentication failed' });
    }
  });

  // Get current session
  app.get<{ Headers: { authorization?: string } }>('/api/auth/session', async (request, reply) => {
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) {
      void reply.code(401).send({ error: 'Missing authorization token' });
      return;
    }

    try {
      const session = await SessionModel.findOne({
        token,
        expiresAt: { $gt: new Date() },
      }).populate<{ userId: { _id: unknown; githubId: number; username: string; email?: string; avatarUrl?: string } }>('userId');

      if (!session || !session.userId) {
        void reply.code(401).send({ error: 'Invalid or expired session' });
        return;
      }

      const userId = session.userId as unknown as { _id: unknown; githubId: number; username: string; email?: string; avatarUrl?: string };

      void reply.send({
        user: {
          id: (userId._id as { toString: () => string }).toString(),
          githubId: userId.githubId,
          username: userId.username,
          email: userId.email,
          avatarUrl: userId.avatarUrl,
        },
      });
    } catch (error) {
      request.log.error({ err: error }, 'Session fetch error');
      void reply.code(500).send({ error: 'Session validation failed' });
    }
  });

  // Logout
  app.post<{ Headers: { authorization?: string } }>('/api/auth/logout', async (request, reply) => {
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) {
      void reply.code(204).send();
      return;
    }

    try {
      await SessionModel.deleteOne({ token });
      void reply.code(204).send();
    } catch (error) {
      request.log.error({ err: error }, 'Logout error');
      void reply.code(500).send({ error: 'Logout failed' });
    }
  });
}