import fs from 'node:fs/promises';
import js from '@eslint/js';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import type { z } from 'zod';
import {
  type ESLintRawMessage,
  resolveSafeWorkspacePath,
  type RunESLintInputSchema,
  type RunESLintOutput,
  type ToolExecutionContext,
} from './tool-registry.js';

const LINTABLE_REGEX = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i;

function createControlledESLint(workspacePath: string): ESLint {
  return new ESLint({
    cwd: workspacePath,
    // Security critical: never discover or execute untrusted PR repository eslint config files on the host.
    overrideConfigFile: true,
    overrideConfig: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      {
        languageOptions: {
          ecmaVersion: 'latest',
          sourceType: 'module',
        },
        rules: {
          'no-unused-vars': 'off',
          '@typescript-eslint/no-unused-vars': [
            'error',
            { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
          ],
          '@typescript-eslint/no-explicit-any': 'warn',
          'no-var': 'error',
          'prefer-const': 'error',
          eqeqeq: ['error', 'always'],
          'no-unreachable': 'error',
          'no-debugger': 'error',
          'no-console': 'warn',
          'no-empty': 'warn',
          'no-duplicate-imports': 'error',
          camelcase: ['warn', { properties: 'never' }],
        },
      },
    ],
  });
}

export async function runControlledESLint(
  input: z.output<typeof RunESLintInputSchema>,
  ctx: ToolExecutionContext,
): Promise<RunESLintOutput> {
  const lintableFiles = input.files.filter((file) => LINTABLE_REGEX.test(file));
  if (lintableFiles.length === 0) {
    return { available: true, messages: [] };
  }

  try {
    const eslint = createControlledESLint(ctx.workspacePath);
    const messages: ESLintRawMessage[] = [];

    for (const relFile of lintableFiles) {
      let fullPath: string;
      try {
        fullPath = resolveSafeWorkspacePath(ctx.workspacePath, relFile);
      } catch {
        continue;
      }

      const code = await fs.readFile(fullPath, 'utf8').catch(() => undefined);
      if (code === undefined || !code.trim()) continue;

      const results = await eslint.lintText(code, { filePath: fullPath });
      for (const res of results) {
        for (const msg of res.messages) {
          messages.push({
            ruleId: msg.ruleId ?? null,
            file: relFile.replaceAll('\\', '/'),
            line: Math.max(1, msg.line),
            column: Math.max(1, msg.column),
            severity: msg.severity === 2 ? 2 : 1,
            message: msg.message,
          });
        }
      }
    }

    return { available: true, messages };
  } catch (err) {
    return {
      available: false,
      messages: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
