import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

const optionalNonEmptyString = z.preprocess((value) => {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
}, z.string().min(1).optional());

const optionalPositiveIntString = z.preprocess((value) => {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
}, z.coerce.number().int().positive().optional());

export function normalizePrivateKeyPem(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim();
}

const pemSchema = z
  .string()
  .transform(normalizePrivateKeyPem)
  .refine(
    (val) => val.includes('-----BEGIN') && val.includes('PRIVATE KEY-----'),
    'GITHUB_PRIVATE_KEY must be a valid PEM private key',
  );

const optionalPemSchema = z.preprocess((value) => {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
}, pemSchema.optional());

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().url().default('http://localhost:5173'),

  MONGODB_URI: z.string().min(1).default('mongodb://localhost:27017/reviewmesh'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

  GITHUB_APP_ID: optionalPositiveIntString,
  GITHUB_PRIVATE_KEY: optionalPemSchema,
  GITHUB_WEBHOOK_SECRET: optionalNonEmptyString,
  REVIEWMESH_STAGING_PR: z
    .string()
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[1-9]\d*$/)
    .optional(),
  REVIEWMESH_STATIC_REVIEW_ONLY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),

  GITHUB_CLIENT_ID: optionalNonEmptyString,
  GITHUB_CLIENT_SECRET: optionalNonEmptyString,
  SESSION_SECRET: z.string().min(16).default('dev-only-session-secret-change-me'),

  GEMINI_API_KEY: optionalNonEmptyString,
  GEMINI_MODEL_FAST: z.string().min(1).default('gemini-2.5-flash'),
  GEMINI_MODEL_REASONING: z.string().min(1).default('gemini-2.5-pro'),

  AGENT_MAX_STEPS: z.coerce.number().int().min(1).max(20).default(6),
  AGENT_STEP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  RUN_TOKEN_BUDGET: z.coerce.number().int().min(1000).max(2000000).default(120000),
  SANDBOX_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  SANDBOX_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(3),
});

export type AppEnv = z.infer<typeof EnvSchema>;

export interface GitHubAppCredentials {
  appId: number;
  privateKey: string;
}

export class ConfigValidationError extends Error {
  public readonly issues: z.ZodIssue[];

  constructor(message: string, issues: z.ZodIssue[] = []) {
    super(message);
    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}

export function parseEnv(source: Record<string, string | undefined>): AppEnv {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new ConfigValidationError(
      `Invalid environment configuration: ${details}`,
      result.error.issues,
    );
  }
  return result.data;
}

function findNearestEnvFile(startDir: string): string | undefined {
  let current = path.resolve(startDir);
  let parent = path.dirname(current);
  while (parent !== current) {
    const candidate = path.join(current, '.env');
    if (fs.existsSync(candidate)) {
      return candidate;
    }
    current = parent;
    parent = path.dirname(current);
  }
  const rootCandidate = path.join(current, '.env');
  return fs.existsSync(rootCandidate) ? rootCandidate : undefined;
}

export function loadEnv(options?: { envFilePath?: string; override?: boolean }): AppEnv {
  const envFile = options?.envFilePath ?? findNearestEnvFile(process.cwd());
  if (envFile && fs.existsSync(envFile)) {
    dotenv.config({ path: envFile, override: options?.override ?? false });
  }
  return parseEnv(process.env);
}

export function requireGitHubAppCredentials(env: AppEnv): GitHubAppCredentials {
  if (env.GITHUB_APP_ID === undefined || env.GITHUB_PRIVATE_KEY === undefined) {
    throw new ConfigValidationError(
      'Missing required GitHub App credentials: set GITHUB_APP_ID and GITHUB_PRIVATE_KEY in .env',
    );
  }
  return {
    appId: env.GITHUB_APP_ID,
    privateKey: env.GITHUB_PRIVATE_KEY,
  };
}
