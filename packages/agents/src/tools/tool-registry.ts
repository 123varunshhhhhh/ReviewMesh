import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Logger } from '@reviewmesh/shared';
import { z } from 'zod';

const execFileAsync = promisify(execFile);

export type BuiltInToolName =
  'readFile' | 'searchRepo' | 'runSemgrep' | 'runESLint' | 'runInSandbox';

export interface ToolExecutionContext {
  workspacePath: string;
  logger: Logger;
  traceId: string;
}

export interface ToolDefinition<TInput, TOutput> {
  name: BuiltInToolName;
  description: string;
  inputSchema: z.ZodType<TInput, z.ZodTypeDef, unknown>;
  execute: (input: TInput, context: ToolExecutionContext) => Promise<TOutput>;
}

export class PathTraversalError extends Error {
  constructor(requestedPath: string) {
    super(`Access denied: path "${requestedPath}" escapes repository workspace`);
    this.name = 'PathTraversalError';
  }
}

export function resolveSafeWorkspacePath(workspacePath: string, targetPath: string): string {
  const root = path.resolve(workspacePath);
  const resolved = path.resolve(root, targetPath);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new PathTraversalError(targetPath);
  }
  return resolved;
}

// --- Tool input/output contracts ---

export const ReadFileInputSchema = z.object({
  path: z.string().min(1),
  startLine: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
  maxBytes: z.number().int().positive().max(262_144).default(65_536),
});

export interface ReadFileOutput {
  path: string;
  content: string;
  totalLines: number;
  truncated: boolean;
}

export const SearchRepoInputSchema = z.object({
  query: z.string().min(1),
  isRegex: z.boolean().default(false),
  fileExtensions: z.array(z.string().min(1)).optional(),
  maxMatches: z.number().int().min(1).max(200).default(50),
});

export interface SearchRepoMatch {
  file: string;
  line: number;
  preview: string;
}

export interface SearchRepoOutput {
  matches: SearchRepoMatch[];
  truncated: boolean;
}

export const RunSemgrepInputSchema = z.object({
  files: z.array(z.string().min(1)).min(1),
  config: z.string().default('auto'),
});

export interface SemgrepRawFinding {
  ruleId: string;
  file: string;
  line: number;
  endLine?: number;
  severity: string;
  message: string;
}

export interface RunSemgrepOutput {
  available: boolean;
  findings: SemgrepRawFinding[];
  error?: string;
}

export const RunESLintInputSchema = z.object({
  files: z.array(z.string().min(1)).min(1),
});

export interface ESLintRawMessage {
  ruleId: string | null;
  file: string;
  line: number;
  column: number;
  severity: 1 | 2;
  message: string;
}

export interface RunESLintOutput {
  available: boolean;
  messages: ESLintRawMessage[];
  error?: string;
}

export const RunInSandboxInputSchema = z.object({
  command: z.array(z.string().min(1)).min(1),
  files: z.record(z.string(), z.string()).optional(),
  timeoutMs: z.number().int().min(1000).max(60_000).default(30_000),
});

export interface RunInSandboxOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface ToolAdapters {
  runSemgrep?: (
    input: z.output<typeof RunSemgrepInputSchema>,
    ctx: ToolExecutionContext,
  ) => Promise<RunSemgrepOutput>;
  runESLint?: (
    input: z.output<typeof RunESLintInputSchema>,
    ctx: ToolExecutionContext,
  ) => Promise<RunESLintOutput>;
  runInSandbox?: (
    input: z.output<typeof RunInSandboxInputSchema>,
    ctx: ToolExecutionContext,
  ) => Promise<RunInSandboxOutput>;
}

const SKIPPED_SEARCH_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next']);

async function collectFiles(
  rootDir: string,
  currentDir: string,
  extensions: Set<string> | undefined,
  acc: string[],
): Promise<void> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!SKIPPED_SEARCH_DIRS.has(entry.name)) {
        await collectFiles(rootDir, path.join(currentDir, entry.name), extensions, acc);
      }
    } else if (entry.isFile()) {
      const fullPath = path.join(currentDir, entry.name);
      if (!extensions || extensions.has(path.extname(entry.name))) {
        acc.push(fullPath);
      }
    }
  }
}

async function defaultSemgrepRunner(
  input: z.output<typeof RunSemgrepInputSchema>,
  ctx: ToolExecutionContext,
): Promise<RunSemgrepOutput> {
  const safeFiles = input.files.map((file) => resolveSafeWorkspacePath(ctx.workspacePath, file));
  try {
    const { stdout } = await execFileAsync(
      'semgrep',
      ['--json', '--quiet', '--config', input.config, ...safeFiles],
      { cwd: ctx.workspacePath, timeout: 25_000, maxBuffer: 5 * 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout) as {
      results?: Array<{
        check_id?: string;
        path?: string;
        start?: { line?: number };
        end?: { line?: number };
        extra?: { severity?: string; message?: string };
      }>;
    };
    const root = path.resolve(ctx.workspacePath);
    const findings: SemgrepRawFinding[] = (parsed.results ?? []).map((item) => ({
      ruleId: item.check_id ?? 'semgrep-rule',
      file: item.path
        ? path.relative(root, path.resolve(ctx.workspacePath, item.path)).replaceAll('\\', '/')
        : 'unknown',
      line: item.start?.line ?? 1,
      ...(item.end?.line !== undefined ? { endLine: item.end.line } : {}),
      severity: item.extra?.severity ?? 'WARNING',
      message: item.extra?.message ?? 'Semgrep rule matched',
    }));
    return { available: true, findings };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { available: false, findings: [], error: message };
  }
}

interface RegisteredTool {
  name: BuiltInToolName;
  description: string;
  invoke: (rawInput: unknown, context: ToolExecutionContext) => Promise<unknown>;
}

export class ToolRegistry {
  private readonly tools = new Map<BuiltInToolName, RegisteredTool>();

  public register<TInput, TOutput>(tool: ToolDefinition<TInput, TOutput>): void {
    this.tools.set(tool.name, {
      name: tool.name,
      description: tool.description,
      invoke: (rawInput, context) => {
        const parsedInput = tool.inputSchema.parse(rawInput);
        return tool.execute(parsedInput, context);
      },
    });
  }

  public has(name: BuiltInToolName): boolean {
    return this.tools.has(name);
  }

  public list(): Array<{ name: BuiltInToolName; description: string }> {
    return Array.from(this.tools.values()).map((tool) => ({
      name: tool.name,
      description: tool.description,
    }));
  }

  public async invoke<TOutput = unknown>(
    name: BuiltInToolName,
    rawInput: unknown,
    context: ToolExecutionContext,
  ): Promise<TOutput> {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new Error(`Tool "${name}" is not registered`);
    }
    const result = await tool.invoke(rawInput, context);
    return result as TOutput;
  }
}

export function createDefaultToolRegistry(adapters?: ToolAdapters): ToolRegistry {
  const registry = new ToolRegistry();

  registry.register({
    name: 'readFile',
    description: 'Safely read a file or line range inside the cloned repository workspace.',
    inputSchema: ReadFileInputSchema,
    execute: async (input, ctx): Promise<ReadFileOutput> => {
      const target = resolveSafeWorkspacePath(ctx.workspacePath, input.path);
      const rawBuffer = await fs.readFile(target);
      const truncatedByBytes = rawBuffer.length > input.maxBytes;
      const slicedBuffer = truncatedByBytes ? rawBuffer.subarray(0, input.maxBytes) : rawBuffer;
      const lines = slicedBuffer.toString('utf8').replace(/\r\n/g, '\n').split('\n');

      const start = Math.max(1, input.startLine ?? 1);
      const end = Math.min(lines.length, input.endLine ?? lines.length);
      const content = lines.slice(start - 1, end).join('\n');

      return {
        path: input.path,
        content,
        totalLines: lines.length,
        truncated: truncatedByBytes,
      };
    },
  });

  registry.register({
    name: 'searchRepo',
    description: 'Search files in the repository workspace by literal text or regular expression.',
    inputSchema: SearchRepoInputSchema,
    execute: async (input, ctx): Promise<SearchRepoOutput> => {
      const root = path.resolve(ctx.workspacePath);
      const extensions = input.fileExtensions ? new Set(input.fileExtensions) : undefined;
      const files: string[] = [];
      await collectFiles(root, root, extensions, files);

      const matcher = input.isRegex ? new RegExp(input.query) : undefined;
      const matches: SearchRepoMatch[] = [];
      let truncated = false;

      for (const filePath of files) {
        if (matches.length >= input.maxMatches) {
          truncated = true;
          break;
        }
        const raw = await fs.readFile(filePath, 'utf8').catch(() => '');
        if (!raw) continue;
        const lines = raw.replace(/\r\n/g, '\n').split('\n');
        const relPath = path.relative(root, filePath).replaceAll('\\', '/');

        for (let idx = 0; idx < lines.length; idx += 1) {
          const lineText = lines[idx] ?? '';
          const matched = matcher ? matcher.test(lineText) : lineText.includes(input.query);
          if (matched) {
            matches.push({
              file: relPath,
              line: idx + 1,
              preview: lineText.trim().slice(0, 200),
            });
            if (matches.length >= input.maxMatches) {
              truncated = true;
              break;
            }
          }
        }
      }

      return { matches, truncated };
    },
  });

  registry.register({
    name: 'runSemgrep',
    description: 'Run Semgrep static security rules on target files.',
    inputSchema: RunSemgrepInputSchema,
    execute: (input, ctx) =>
      adapters?.runSemgrep ? adapters.runSemgrep(input, ctx) : defaultSemgrepRunner(input, ctx),
  });

  registry.register({
    name: 'runESLint',
    description:
      'Run controlled ESLint static rules on target files without executing repo configs.',
    inputSchema: RunESLintInputSchema,
    execute: (input, ctx) =>
      adapters?.runESLint
        ? adapters.runESLint(input, ctx)
        : Promise.resolve({
            available: false,
            messages: [],
            error: 'ESLint runner is configured in Phase 4 StyleAgent',
          }),
  });

  registry.register({
    name: 'runInSandbox',
    description: 'Execute untrusted test or exploit code inside an isolated Docker sandbox.',
    inputSchema: RunInSandboxInputSchema,
    execute: (input, ctx) => {
      if (!adapters?.runInSandbox) {
        return Promise.reject(
          new Error('Docker sandbox runner is required; untrusted code never executes on the host'),
        );
      }
      return adapters.runInSandbox(input, ctx);
    },
  });

  return registry;
}
