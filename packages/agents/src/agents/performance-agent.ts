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
import { analyzePerformanceAst, type AstPerformanceSignal } from '../tools/ast-analyzer.js';
import {
  createDefaultToolRegistry,
  type ReadFileOutput,
  type ToolRegistry,
} from '../tools/tool-registry.js';

export interface PerformanceAgentOptions extends BaseAgentConfig {
  llm: LLMProvider;
  toolRegistry?: ToolRegistry;
}

const PerformanceFindingItemSchema = z.object({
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

const PerformanceFindingsResponseSchema = z.object({
  findings: z.array(PerformanceFindingItemSchema),
});

const PERFORMANCE_SYSTEM_PROMPT = `You are the Performance Agent in ReviewMesh, a senior backend performance engineer.
Review JavaScript, TypeScript, and Python source. Analyze the changed code and any JavaScript/TypeScript AST signals for genuine performance, scalability, and resource-management bugs:
- N+1 database/network queries inside loops and comprehensions, including helper functions called per item
- Repeated sorting, materializing rows before pagination, and repeated scans of growing lists
- Nested loops (O(n^2)+) on dynamic datasets
- Blocking synchronous I/O (readFileSync, execSync, pbkdf2Sync) on async request paths
- Unbounded queries missing pagination/limits or missing database indexes
- Memory leaks (unbounded caches, uncleaned timers/event listeners)

Triage AST signals carefully: confirm real bottlenecks, filter benign small fixed-size loops if clearly bounded, and provide actionable optimizations (e.g. batch queries with $in/JOIN, Set/Map O(1) lookup, Promise.all, .limit(), index recommendation).
Return strict JSON:
{
  "findings": [
    {
      "file": "exact/file/path.py",
      "line": 15,
      "severity": "critical" | "high" | "medium" | "low" | "info",
      "message": "Concise performance issue summary",
      "confidence": 0.89,
      "evidence": "Exact code or AST pattern",
      "suggestedFix": "Concrete optimization strategy",
      "ruleId": "optional-pattern-id"
    }
  ]
}`;

export function buildFallbackPerformanceFindings(
  signals: readonly AstPerformanceSignal[],
): Finding[] {
  return signals.map((sig) =>
    FindingSchema.parse({
      file: sig.file,
      line: sig.line,
      endLine: sig.endLine,
      severity: sig.severity,
      category: 'performance',
      message: sig.message,
      confidence: sig.pattern === 'db-or-io-in-loop' ? 0.85 : 0.76,
      evidence: sig.evidence || `AST pattern "${sig.pattern}" detected`,
      ruleId: `ast.${sig.pattern}`,
      agent: 'performance',
    }),
  );
}

export class PerformanceAgent extends BaseAgent {
  public readonly name: AgentName = 'performance';
  private readonly llm: LLMProvider;
  private readonly toolRegistry: ToolRegistry;

  constructor(options: PerformanceAgentOptions) {
    super(options);
    this.llm = options.llm;
    this.toolRegistry = options.toolRegistry ?? createDefaultToolRegistry();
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
        inputSummary: `Reading ${targetFiles.length} code files for performance analysis`,
      },
      async () => {
        const loaded: ReviewSource[] = [];
        for (const file of targetFiles.slice(0, 12)) {
          try {
            const read = await this.toolRegistry.invoke<ReadFileOutput>(
              'readFile',
              { path: file, maxBytes: 49_152 },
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

    const astFiles = fileContents.filter(
      (source) => !source.fromDiff && isJavaScriptFamily(source.file),
    );
    const astSignals = astFiles.length
      ? await helpers.runStep<AstPerformanceSignal[]>(
          {
            actionType: 'tool_call',
            toolName: 'astAnalyzer',
            inputSummary: `Parsing TypeScript/JS AST across ${astFiles.length} files`,
          },
          () => {
            const signals = analyzePerformanceAst(astFiles);
            return Promise.resolve({
              output: signals,
              outputSummary: `AST analysis found ${signals.length} performance signals`,
            });
          },
        )
      : [];

    const userPrompt = this.buildPrompt(context, fileContents, astSignals);

    return helpers.runStep<Finding[]>(
      {
        actionType: 'llm_call',
        toolName: this.llm.name,
        inputSummary: `Reasoning over ${astSignals.length} AST signals across ${fileContents.length} files`,
        retryable: true,
        maxRetries: 2,
        requiresTokenBudget: true,
      },
      async () => {
        const response = await this.llm.generateJSON({
          systemPrompt: PERFORMANCE_SYSTEM_PROMPT,
          userPrompt,
          schema: PerformanceFindingsResponseSchema,
          modelTier: 'reasoning',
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
              category: 'performance',
              message: item.message,
              confidence: item.confidence,
              evidence: item.evidence,
              ...(item.suggestedFix !== undefined ? { suggestedFix: item.suggestedFix } : {}),
              ...(item.ruleId !== undefined ? { ruleId: item.ruleId } : {}),
              agent: 'performance',
            }),
          );
        }

        return {
          output: findings,
          outputSummary: `Produced ${findings.length} performance findings`,
          tokenUsage: response.usage,
        };
      },
    );
  }

  private buildPrompt(
    context: AgentExecutionContext,
    files: ReviewSource[],
    signals: AstPerformanceSignal[],
  ): string {
    const numberedFiles = files
      .map((f) => {
        const numbered = formatReviewSource(f, 220);
        return `### File: ${f.file}\n\`\`\`\n${numbered}\n\`\`\``;
      })
      .join('\n\n');

    return [
      `Repository: ${context.repoFullName}`,
      `PR #${context.prNumber}`,
      '',
      'AST static performance signals:',
      JSON.stringify(signals, null, 2),
      '',
      'Target files (1-indexed line numbers):',
      numberedFiles,
    ].join('\n');
  }
}
