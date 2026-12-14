import { type AgentName, type Finding, FindingSchema, SeveritySchema } from '@reviewmesh/shared';
import { z } from 'zod';
import {
  type AgentExecutionContext,
  type AgentExecutionHelpers,
  BaseAgent,
  type BaseAgentConfig,
} from '../core/base-agent.js';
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
Analyze the changed code and AST analysis signals for genuine performance, scalability, and resource-management bugs:
- N+1 database/network queries inside loops
- Nested loops (O(n^2)+) on dynamic datasets
- Blocking synchronous I/O (readFileSync, execSync, pbkdf2Sync) on async request paths
- Unbounded queries missing pagination/limits or missing database indexes
- Memory leaks (unbounded caches, uncleaned timers/event listeners)

Triage AST signals carefully: confirm real bottlenecks, filter benign small fixed-size loops if clearly bounded, and provide actionable optimizations (e.g. batch queries with $in/JOIN, Set/Map O(1) lookup, Promise.all, .limit(), index recommendation).
Return strict JSON:
{
  "findings": [
    {
      "file": "exact/file/path.ts",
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
    const targetFiles = (
      context.targetFiles && context.targetFiles.length > 0
        ? context.targetFiles
        : context.diffFiles.map((f) => f.filename)
    ).filter((file) => /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(file));

    if (targetFiles.length === 0) {
      return [];
    }

    const toolCtx = {
      workspacePath: context.workspacePath,
      logger: context.logger,
      traceId: context.traceId,
    };

    const fileContents = await helpers.runStep<Array<{ file: string; content: string }>>(
      {
        actionType: 'tool_call',
        toolName: 'readFile',
        inputSummary: `Reading ${targetFiles.length} code files for AST analysis`,
      },
      async () => {
        const loaded: Array<{ file: string; content: string }> = [];
        for (const file of targetFiles.slice(0, 12)) {
          try {
            const read = await this.toolRegistry.invoke<ReadFileOutput>(
              'readFile',
              { path: file, maxBytes: 49_152 },
              toolCtx,
            );
            loaded.push({ file, content: read.content });
          } catch {
            const diffMatch = context.diffFiles.find((d) => d.filename === file);
            if (diffMatch?.patch) {
              loaded.push({ file, content: diffMatch.patch });
            }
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

    const astSignals = await helpers.runStep<AstPerformanceSignal[]>(
      {
        actionType: 'tool_call',
        toolName: 'astAnalyzer',
        inputSummary: `Parsing TypeScript/JS AST across ${fileContents.length} files`,
      },
      () => {
        const signals = analyzePerformanceAst(fileContents);
        return Promise.resolve({
          output: signals,
          outputSummary: `AST analysis found ${signals.length} performance signals`,
        });
      },
    );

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
    files: Array<{ file: string; content: string }>,
    signals: AstPerformanceSignal[],
  ): string {
    const numberedFiles = files
      .map((f) => {
        const numbered = f.content
          .replace(/\r\n/g, '\n')
          .split('\n')
          .slice(0, 220)
          .map((line, i) => `${i + 1}: ${line}`)
          .join('\n');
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
