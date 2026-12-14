import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { type GeminiClientAdapter, GeminiLLMProvider } from '../src/llm/gemini-provider.js';
import { LLMValidationError } from '../src/llm/llm-provider.js';

const OutputSchema = z.object({
  risk: z.enum(['high', 'low']),
  files: z.array(z.string()),
});

describe('GeminiLLMProvider', () => {
  it('configures JSON mode, strips code fences, and returns validated data with usage', async () => {
    const generateContent = vi.fn(() =>
      Promise.resolve({
        text: '```json\n{"risk":"high","files":["src/auth.ts"]}\n```',
        usageMetadata: {
          promptTokenCount: 120,
          candidatesTokenCount: 30,
          totalTokenCount: 150,
        },
      }),
    );

    const provider = new GeminiLLMProvider({
      apiKey: 'test-key',
      clientAdapter: { generateContent },
      retryBaseDelayMs: 1,
    });

    const result = await provider.generateJSON({
      systemPrompt: 'sys',
      userPrompt: 'user',
      schema: OutputSchema,
      modelTier: 'fast',
    });

    expect(result.data).toEqual({ risk: 'high', files: ['src/auth.ts'] });
    expect(result.usage).toEqual({ promptTokens: 120, completionTokens: 30, totalTokens: 150 });
    expect(result.attempts).toBe(1);
    expect(generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-2.5-flash',
        config: expect.objectContaining({
          responseMimeType: 'application/json',
        }) as unknown,
      }),
    );
  });

  it('auto-retries on invalid JSON and Zod validation errors and accumulates token usage', async () => {
    let callCount = 0;
    const prompts: string[] = [];
    const clientAdapter: GeminiClientAdapter = {
      generateContent: vi.fn((params: Parameters<GeminiClientAdapter['generateContent']>[0]) => {
        callCount += 1;
        prompts.push(params.contents);
        if (callCount === 1) {
          return Promise.resolve({
            text: '{not valid json',
            usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10, totalTokenCount: 60 },
          });
        }
        if (callCount === 2) {
          return Promise.resolve({
            text: JSON.stringify({ risk: 'medium', files: [] }),
            usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 15, totalTokenCount: 75 },
          });
        }
        return Promise.resolve({
          text: JSON.stringify({ risk: 'low', files: ['src/index.ts'] }),
          usageMetadata: { promptTokenCount: 70, candidatesTokenCount: 20, totalTokenCount: 90 },
        });
      }),
    };

    const provider = new GeminiLLMProvider({
      apiKey: 'test-key',
      clientAdapter,
      retryBaseDelayMs: 1,
    });

    const result = await provider.generateJSON({
      systemPrompt: 'sys',
      userPrompt: 'Analyze PR',
      schema: OutputSchema,
      maxRetries: 3,
    });

    expect(result.attempts).toBe(3);
    expect(result.data).toEqual({ risk: 'low', files: ['src/index.ts'] });
    expect(result.usage.totalTokens).toBe(225);
    expect(prompts[1]).toContain('Invalid JSON');
    expect(prompts[2]).toContain('failed schema validation');
  });

  it('throws LLMValidationError when retries are exhausted', async () => {
    const provider = new GeminiLLMProvider({
      apiKey: 'test-key',
      clientAdapter: {
        generateContent: () =>
          Promise.resolve({
            text: '{"wrong":"shape"}',
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
          }),
      },
      retryBaseDelayMs: 1,
    });

    await expect(
      provider.generateJSON({
        systemPrompt: 'sys',
        userPrompt: 'Analyze PR',
        schema: OutputSchema,
        maxRetries: 1,
      }),
    ).rejects.toThrow(LLMValidationError);
  });

  it('retries transient 429 API failures with backoff', async () => {
    let attempts = 0;
    const provider = new GeminiLLMProvider({
      apiKey: 'test-key',
      retryBaseDelayMs: 1,
      clientAdapter: {
        generateContent: () => {
          attempts += 1;
          if (attempts === 1) {
            return Promise.reject(Object.assign(new Error('Rate limited'), { status: 429 }));
          }
          return Promise.resolve({
            text: JSON.stringify({ risk: 'high', files: [] }),
            usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10, totalTokenCount: 30 },
          });
        },
      },
    });

    const res = await provider.generateJSON({
      systemPrompt: 'sys',
      userPrompt: 'go',
      schema: OutputSchema,
    });

    expect(attempts).toBe(2);
    expect(res.data.risk).toBe('high');
  });
});
