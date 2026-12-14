import type { z } from 'zod';
import type { TokenUsage } from '@reviewmesh/shared';

export type ModelTier = 'fast' | 'reasoning';

export interface LLMJsonRequest<T> {
  systemPrompt: string;
  userPrompt: string;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  jsonSchemaHint?: Record<string, unknown>;
  modelTier?: ModelTier;
  temperature?: number;
  maxRetries?: number;
  timeoutMs?: number;
}

export interface LLMJsonResponse<T> {
  data: T;
  rawText: string;
  usage: TokenUsage;
  model: string;
  attempts: number;
}

export interface LLMProvider {
  readonly name: string;
  generateJSON<T>(request: LLMJsonRequest<T>): Promise<LLMJsonResponse<T>>;
}

export class LLMValidationError extends Error {
  public readonly lastRawOutput: string;
  public readonly attempts: number;

  constructor(message: string, lastRawOutput: string, attempts: number) {
    super(message);
    this.name = 'LLMValidationError';
    this.lastRawOutput = lastRawOutput;
    this.attempts = attempts;
  }
}

export class LLMProviderError extends Error {
  public readonly statusCode: number | undefined;
  public readonly retryable: boolean;

  constructor(message: string, options?: { statusCode?: number; retryable?: boolean }) {
    super(message);
    this.name = 'LLMProviderError';
    this.statusCode = options?.statusCode;
    this.retryable = options?.retryable ?? false;
  }
}

export class TokenBudgetExceededError extends Error {
  public readonly limit: number;
  public readonly used: number;

  constructor(limit: number, used: number) {
    super(`Token budget exceeded (${used}/${limit} tokens used)`);
    this.name = 'TokenBudgetExceededError';
    this.limit = limit;
    this.used = used;
  }
}

export class TokenBudgetTracker {
  private readonly limit: number;
  private promptTokens = 0;
  private completionTokens = 0;
  private totalTokens = 0;

  constructor(limit: number) {
    if (!Number.isFinite(limit) || limit <= 0) {
      throw new Error(`Invalid token budget limit: ${limit}`);
    }
    this.limit = limit;
  }

  public assertAvailable(): void {
    if (this.totalTokens >= this.limit) {
      throw new TokenBudgetExceededError(this.limit, this.totalTokens);
    }
  }

  public consume(usage: TokenUsage): void {
    this.promptTokens += usage.promptTokens;
    this.completionTokens += usage.completionTokens;
    this.totalTokens += usage.totalTokens;
  }

  public remaining(): number {
    return Math.max(0, this.limit - this.totalTokens);
  }

  public isExhausted(): boolean {
    return this.totalTokens >= this.limit;
  }

  public snapshot(): TokenUsage & { limit: number } {
    return {
      limit: this.limit,
      promptTokens: this.promptTokens,
      completionTokens: this.completionTokens,
      totalTokens: this.totalTokens,
    };
  }
}

export function stripJsonCodeFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fencedMatch = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  if (fencedMatch?.[1] !== undefined) {
    return fencedMatch[1].trim();
  }
  return trimmed;
}
