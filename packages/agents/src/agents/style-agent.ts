import { type AgentName, type Finding, FindingSchema, SeveritySchema } from '@reviewmesh/shared';
import { z } from 'zod';
import {
  type AgentExecutionContext,
  type AgentExecutionHelpers,
  BaseAgent,
  type BaseAgentConfig,
} from '../core/base-agent.js';
import {
  formatReviewSource,
  isJavaScriptFamily,
  type ReviewSource,
  reviewSourceFromDiff,
  supportsSpecialistSource,
} from '../core/review-source.js';
import type { LLMProvider } from '../llm/llm-provider.js';
import { runControlledESLint } from '../tools/eslint-runner.js';
import { RepoStyleRagService, type SimilarStyleMatch } from '../tools/rag-indexer.js';
import {
  createDefaultToolRegistry,
  type ESLintRawMessage,
  type ReadFileOutput,
  type RunESLintOutput,
  type ToolRegistry,
} from '../tools/tool-registry.js';

export interface StyleAgentOptions extends BaseAgentConfig {
  llm: LLMProvider;
  toolRegistry?: ToolRegistry;
  ragService?: RepoStyleRagService;
  baselineDirs?: readonly string[];
}

const StyleFindingItemSchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  endLine: z.number().int().positive().optional(),
  severity: SeveritySchema,
  message: z.string().min(1),
  confidence: z.number().min(0).max(1),
  evidence: z.string().min(1),
  suggestedFix: z.string().optional(),
  ruleId: z.string().optional(),
});

const StyleFindingsResponseSchema = z.object({
  findings: z.array(StyleFindingItemSchema),
});

const STYLE_SYSTEM_PROMPT = `You are the Style & Conventions Agent in ReviewMesh, a staff engineer guarding codebase readability and consistency.
Review JavaScript, TypeScript, and Python. For JavaScript and TypeScript, use these signals when available:
1) ESLint static diagnostics (unused variables, dead/unreachable code, var vs const/let, loose == equality, console.log vs structured logger, camelCase violations)
2) Existing repository style exemplars retrieved via RAG (compare naming conventions, error-handling patterns, logging style, and structural idioms).

For Python, use source and diff context to identify concrete readability and maintainability regressions, such as duplicate SQL projections, inconsistent validation conventions, or responsibilities crossing API and service boundaries. Do not invent lint signals or repo conventions.

Only report actionable convention, dead-code, or maintainability issues with accurate line numbers, clear evidence, and calibrated confidence (0.0-1.0).
Return strict JSON:
{
  "findings": [
    {
      "file": "exact/file/path.py",
      "line": 8,
      "severity": "medium" | "low" | "info" | "high" | "critical",
      "message": "Clear style/convention/dead-code issue",
      "confidence": 0.85,
      "evidence": "ESLint rule or comparison with repository convention",
      "suggestedFix": "Concrete style refactor",
      "ruleId": "optional-eslint-or-convention-rule"
    }
  ]
}`;

export function buildFallbackStyleFindings(messages: readonly ESLintRawMessage[]): Finding[] {
  return messages.map((msg) =>
    FindingSchema.parse({
      file: msg.file,
      line: msg.line,
      severity: msg.severity === 2 ? 'medium' : 'low',
      category: 'style',
      message: msg.message,
      confidence: 0.82,
      evidence: `ESLint (${msg.ruleId ?? 'rule'}) at ${msg.file}:${msg.line}:${msg.column}`,
      ...(msg.ruleId ? { ruleId: msg.ruleId } : {}),
      agent: 'style',
    }),
  );
}

export class StyleAgent extends BaseAgent {
  public readonly name: AgentName = 'style';
  private readonly llm: LLMProvider;
  private readonly toolRegistry: ToolRegistry;
  private readonly ragService: RepoStyleRagService;
  private readonly baselineDirs: readonly string[] | undefined;

  constructor(options: StyleAgentOptions) {
    super(options);
    this.llm = options.llm;
    this.ragService = options.ragService ?? new RepoStyleRagService();
    this.baselineDirs = options.baselineDirs;
    this.toolRegistry =
      options.toolRegistry ??
      createDefaultToolRegistry({
        runESLint: (input, ctx) => runControlledESLint(input, ctx),
      });
  }

  protected async execute(
    helpers: AgentExecutionHelpers,
    context: AgentExecutionContext,
  ): Promise<Finding[]> {
    const assignedFiles =
      context.targetFiles && context.targetFiles.length > 0
        ? context.targetFiles
        : context.diffFiles.map((f) => f.filename);
    const targetFiles = assignedFiles.filter(supportsSpecialistSource);
    const unsupportedFiles = assignedFiles.filter((file) => !supportsSpecialistSource(file));
    if (unsupportedFiles.length > 0) {
      await helpers.skipStep(
        `Unsupported language in ${unsupportedFiles.length} assigned file(s): ${unsupportedFiles.join(', ')}`,
      );
    }

    if (targetFiles.length === 0) {
      return [];
    }

    const toolCtx = {
      workspacePath: context.workspacePath,
      logger: context.logger,
      traceId: context.traceId,
    };

    const fileContents = await helpers.runStep<ReviewSource[]>(
      {
        actionType: 'tool_call',
        toolName: 'readFile',
        inputSummary: `Reading ${targetFiles.length} files for style & RAG analysis`,
      },
      async () => {
        const loaded: ReviewSource[] = [];
        for (const file of targetFiles.slice(0, 12)) {
          try {
            const read = await this.toolRegistry.invoke<ReadFileOutput>(
              'readFile',
              { path: file, maxBytes: 32_768 },
              toolCtx,
            );
            loaded.push({ file, content: read.content });
          } catch {
            const fallback = reviewSourceFromDiff(
              context.diffFiles.find((diff) => diff.filename === file),
            );
            if (fallback) loaded.push(fallback);
          }
        }
        return {
          output: loaded,
          outputSummary: `Loaded ${loaded.length} files`,
        };
      },
    );

    if (fileContents.length === 0) {
      return [];
    }

    const jsFiles = fileContents.filter((source) => isJavaScriptFamily(source.file));
    const lintFiles = jsFiles.filter((source) => !source.fromDiff).map((source) => source.file);
    const eslintMessages = lintFiles.length
      ? (
          await helpers.runStep<RunESLintOutput>(
            {
              actionType: 'tool_call',
              toolName: 'runESLint',
              inputSummary: `Running controlled ESLint checks on ${lintFiles.length} files`,
            },
            async () => {
              const res = await this.toolRegistry.invoke<RunESLintOutput>(
                'runESLint',
                { files: lintFiles },
                toolCtx,
              );
              return {
                output: res,
                outputSummary: `ESLint reported ${res.messages.length} diagnostics`,
              };
            },
          )
        ).messages
      : [];

    const ragExemplars = jsFiles.length
      ? await helpers.runStep<SimilarStyleMatch[]>(
          {
            actionType: 'tool_call',
            toolName: 'ragIndexer',
            inputSummary: `Retrieving repo convention exemplars via RAG`,
          },
          async () => {
            const excludeSet = new Set(targetFiles.map((f) => f.replaceAll('\\', '/')));
            await this.ragService.indexWorkspace({
              repositoryId: context.repoFullName,
              commitSha: context.baseSha,
              workspacePath: context.workspacePath,
              excludeRelativeFiles: excludeSet,
              ...(this.baselineDirs !== undefined ? { baselineDirs: this.baselineDirs } : {}),
              maxChunks: 60,
            });

            const combinedQuery = jsFiles.map((f) => f.content.slice(0, 600)).join('\n');
            const matches = await this.ragService.queryConventions({
              repositoryId: context.repoFullName,
              queryCode: combinedQuery,
              topK: 3,
            });

            return {
              output: matches,
              outputSummary: `Retrieved ${matches.length} repo convention exemplars`,
            };
          },
        )
      : [];

    const userPrompt = this.buildPrompt(context, fileContents, eslintMessages, ragExemplars);

    return helpers.runStep<Finding[]>(
      {
        actionType: 'llm_call',
        toolName: this.llm.name,
        inputSummary: `Comparing ${eslintMessages.length} ESLint diagnostics against ${ragExemplars.length} RAG exemplars`,
        retryable: true,
        maxRetries: 2,
        requiresTokenBudget: true,
      },
      async () => {
        const response = await this.llm.generateJSON({
          systemPrompt: STYLE_SYSTEM_PROMPT,
          userPrompt,
          schema: StyleFindingsResponseSchema,
          modelTier: 'fast',
          temperature: 0.1,
        });

        const validFiles = new Set(targetFiles);
        const findings: Finding[] = [];
        for (const item of response.data.findings) {
          if (!validFiles.has(item.file)) continue;
          findings.push(
            FindingSchema.parse({
              file: item.file,
              line: item.line,
              ...(item.endLine !== undefined ? { endLine: item.endLine } : {}),
              severity: item.severity,
              category: 'style',
              message: item.message,
              confidence: item.confidence,
              evidence: item.evidence,
              ...(item.suggestedFix !== undefined ? { suggestedFix: item.suggestedFix } : {}),
              ...(item.ruleId !== undefined ? { ruleId: item.ruleId } : {}),
              agent: 'style',
            }),
          );
        }

        return {
          output: findings,
          outputSummary: `Produced ${findings.length} style findings`,
          tokenUsage: response.usage,
        };
      },
    );
  }

  private buildPrompt(
    context: AgentExecutionContext,
    files: ReviewSource[],
    eslintMessages: ESLintRawMessage[],
    exemplars: SimilarStyleMatch[],
  ): string {
    const numberedFiles = files
      .map((f) => {
        const numbered = formatReviewSource(f, 180);
        return `### File: ${f.file}\n\`\`\`\n${numbered}\n\`\`\``;
      })
      .join('\n\n');

    const exemplarsText =
      exemplars.length > 0
        ? exemplars
            .map(
              (ex) =>
                `### Repo Exemplar: ${ex.filePath}#${ex.symbolName} (similarity=${ex.score.toFixed(2)})\n\`\`\`\n${ex.content.slice(0, 800)}\n\`\`\``,
            )
            .join('\n\n')
        : 'No existing repository exemplars available.';

    return [
      `Repository: ${context.repoFullName}`,
      `PR #${context.prNumber}`,
      '',
      'ESLint static diagnostics:',
      JSON.stringify(eslintMessages, null, 2),
      '',
      'Existing JavaScript/TypeScript repository style exemplars (RAG):',
      exemplarsText,
      '',
      'Target PR files (1-indexed lines):',
      numberedFiles,
    ].join('\n');
  }
}
