import { GoogleGenAI } from '@google/genai';
import type { TokenUsage } from '@reviewmesh/shared';
import { retryWithBackoff } from '../core/retry.js';
import {
  type LLMJsonRequest,
  type LLMJsonResponse,
  type LLMProvider,
  LLMProviderError,
  LLMValidationError,
  stripJsonCodeFence,
} from './llm-provider.js';

export interface GeminiRawResponse {
  text: string | undefined;
  usageMetadata?:
    | {
        promptTokenCount?: number | undefined;
        candidatesTokenCount?: number | undefined;
        totalTokenCount?: number | undefined;
      }
    | undefined;
}

export interface GeminiClientAdapter {
  generateContent(params: {
    model: string;
    contents: string;
    config: {
      systemInstruction: string;
      responseMimeType: string;
      temperature: number;
      responseJsonSchema?: Record<string, unknown>;
    };
  }): Promise<GeminiRawResponse>;
}

export interface GeminiProviderOptions {
  apiKey: string;
  fastModel?: string;
  reasoningModel?: string;
  clientAdapter?: GeminiClientAdapter;
  retryBaseDelayMs?: number;
}

function extractStatusCode(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  if ('status' in err && typeof (err as { status?: unknown }).status === 'number') {
    return (err as { status: number }).status;
  }
  if ('statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number') {
    return (err as { statusCode: number }).statusCode;
  }
  return undefined;
}

function isRetryableStatus(statusCode: number | undefined): boolean {
  if (statusCode === undefined) return true; // Network / timeout errors are transient
  return statusCode === 429 || statusCode >= 500;
}

function addTokenUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    totalTokens: a.totalTokens + b.totalTokens,
  };
}

export class GeminiLLMProvider implements LLMProvider {
  public readonly name = 'gemini';
  private readonly fastModel: string;
  private readonly reasoningModel: string;
  private readonly client: GeminiClientAdapter;
  private readonly retryBaseDelayMs: number;

  constructor(options: GeminiProviderOptions) {
    if (!options.apiKey && !options.clientAdapter) {
      throw new Error('GEMINI_API_KEY is required for GeminiLLMProvider');
    }

    this.fastModel = options.fastModel ?? 'gemini-2.5-flash';
    this.reasoningModel = options.reasoningModel ?? 'gemini-2.5-pro';
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 400;

    if (options.clientAdapter) {
      this.client = options.clientAdapter;
    } else {
      const ai = new GoogleGenAI({ apiKey: options.apiKey });
      this.client = {
        async generateContent(params) {
          const response = await ai.models.generateContent({
            model: params.model,
            contents: params.contents,
            config: params.config,
          });
          return {
            text: response.text,
            usageMetadata: response.usageMetadata,
          };
        },
      };
    }
  }

  public async generateJSON<T>(request: LLMJsonRequest<T>): Promise<LLMJsonResponse<T>> {
    const model = request.modelTier === 'reasoning' ? this.reasoningModel : this.fastModel;
    const maxValidationAttempts = Math.max(1, (request.maxRetries ?? 2) + 1);
    let accumulatedUsage: TokenUsage = {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    };

    let currentPrompt = request.userPrompt;
    let lastRawText = '';
    let lastValidationMessage = 'No output received';

    for (let attempt = 1; attempt <= maxValidationAttempts; attempt += 1) {
      const response = await retryWithBackoff(
        async () => {
          try {
            return await this.client.generateContent({
              model,
              contents: currentPrompt,
              config: {
                systemInstruction: request.systemPrompt,
                responseMimeType: 'application/json',
                temperature: request.temperature ?? 0.1,
                ...(request.jsonSchemaHint ? { responseJsonSchema: request.jsonSchemaHint } : {}),
              },
            });
          } catch (err) {
            const statusCode = extractStatusCode(err);
            const message = err instanceof Error ? err.message : String(err);
            throw new LLMProviderError(`Gemini API request failed: ${message}`, {
              ...(statusCode !== undefined ? { statusCode } : {}),
              retryable: isRetryableStatus(statusCode),
            });
          }
        },
        {
          maxRetries: 2,
          baseDelayMs: this.retryBaseDelayMs,
          shouldRetry: (err) => err instanceof LLMProviderError && err.retryable,
        },
      );

      const promptTokens = response.usageMetadata?.promptTokenCount ?? 0;
      const completionTokens = response.usageMetadata?.candidatesTokenCount ?? 0;
      const totalTokens =
        response.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens;

      accumulatedUsage = addTokenUsage(accumulatedUsage, {
        promptTokens,
        completionTokens,
        totalTokens,
      });

      lastRawText = response.text ?? '';
      const cleaned = stripJsonCodeFence(lastRawText);

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(cleaned);
      } catch (parseErr) {
        lastValidationMessage =
          parseErr instanceof Error ? `Invalid JSON: ${parseErr.message}` : 'Invalid JSON syntax';
        currentPrompt = `${request.userPrompt}\n\nYour previous output was not valid JSON (${lastValidationMessage}). Return ONLY a valid JSON object matching the required schema without markdown fences or prose.`;
        continue;
      }

      const validated = request.schema.safeParse(parsedJson);
      if (validated.success) {
        return {
          data: validated.data,
          rawText: cleaned,
          usage: accumulatedUsage,
          model,
          attempts: attempt,
        };
      }

      lastValidationMessage = validated.error.issues
        .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
        .join('; ');

      currentPrompt = `${request.userPrompt}\n\nYour previous JSON failed schema validation (${lastValidationMessage}). Fix those exact fields and return ONLY valid JSON.`;
    }

    throw new LLMValidationError(
      `Gemini output failed JSON/schema validation after ${maxValidationAttempts} attempts: ${lastValidationMessage}`,
      lastRawText,
      maxValidationAttempts,
    );
  }
}
