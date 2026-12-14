import { type AgentName, type Finding, FindingSchema, SeveritySchema } from '@reviewmesh/shared';
import { z } from 'zod';
import {
  type AgentExecutionContext,
  type AgentExecutionHelpers,
  BaseAgent,
  type BaseAgentConfig,
} from '../core/base-agent.js';
import type { LLMProvider } from '../llm/llm-provider.js';
import { runSemgrepWithFallback } from '../tools/semgrep-runner.js';
import {
  createDefaultToolRegistry,
  type ReadFileOutput,
  type RunSemgrepOutput,
  type SemgrepRawFinding,
  type ToolRegistry,
} from '../tools/tool-registry.js';

export interface SecurityAgentOptions extends BaseAgentConfig {
  llm: LLMProvider;
  toolRegistry?: ToolRegistry;
}

const SecurityTriageItemSchema = z.object({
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

const SecurityTriageResponseSchema = z.object({
  findings: z.array(SecurityTriageItemSchema),
});

const SECURITY_SYSTEM_PROMPT = `You are the Security Agent in ReviewMesh, a senior application security engineer.
Analyze the changed code and any Semgrep/static scanner signals for real security vulnerabilities:
- SQL/NoSQL injection (string concatenation or template interpolation in queries)
- Hardcoded secrets, API keys, passwords, JWT secrets
- Command injection (child_process exec/execSync with dynamic input)
- Unsafe eval / new Function
- Path traversal (unvalidated req input passed to fs operations)
- Missing authentication/authorization checks, JWT signature bypass, weak randomness for tokens, XSS, insecure TLS.

Triage static findings carefully: drop clear false positives, keep true positives with precise line numbers, clear evidence, actionable remediation, and calibrated confidence scores (0.0-1.0).
Return strict JSON:
{
  "findings": [
    {
      "file": "exact/file/path.ts",
      "line": 12,
      "severity": "critical" | "high" | "medium" | "low" | "info",
      "message": "Concise vulnerability description",
      "confidence": 0.92,
      "evidence": "Exact vulnerable expression or call",
      "suggestedFix": "Concrete secure replacement",
      "ruleId": "optional-rule-id"
    }
  ]
}`;

export function buildFallbackSecurityFindings(raw: readonly SemgrepRawFinding[]): Finding[] {
  return raw.map((item) =>
    FindingSchema.parse({
      file: item.file,
      line: item.line,
      ...(item.endLine !== undefined ? { endLine: item.endLine } : {}),
      severity: item.severity === 'ERROR' ? 'high' : 'medium',
      category: 'security',
      message: item.message,
      confidence: 0.72,
      evidence: `Static rule ${item.ruleId} matched at ${item.file}:${item.line}`,
      ruleId: item.ruleId,
      agent: 'security',
    }),
  );
}

export class SecurityAgent extends BaseAgent {
  public readonly name: AgentName = 'security';
  private readonly llm: LLMProvider;
  private readonly toolRegistry: ToolRegistry;

  constructor(options: SecurityAgentOptions) {
    super(options);
    this.llm = options.llm;
    this.toolRegistry =
      options.toolRegistry ??
      createDefaultToolRegistry({
        runSemgrep: (input, ctx) => runSemgrepWithFallback(input, ctx),
      });
  }

  protected async execute(
    helpers: AgentExecutionHelpers,
    context: AgentExecutionContext,
  ): Promise<Finding[]> {
    const targetFiles = (
      context.targetFiles && context.targetFiles.length > 0
        ? context.targetFiles
        : context.diffFiles.map((f) => f.filename)
    ).filter((file) => !/\.(?:md|png|jpg|jpeg|gif|svg|lock|yaml)$/i.test(file));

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
        inputSummary: `Reading ${targetFiles.length} target files`,
      },
      async () => {
        const readResults: Array<{ file: string; content: string }> = [];
        for (const file of targetFiles.slice(0, 12)) {
          try {
            const read = await this.toolRegistry.invoke<ReadFileOutput>(
              'readFile',
              { path: file, maxBytes: 32_768 },
              toolCtx,
            );
            readResults.push({ file, content: read.content });
          } catch {
            // File may only exist as diff patch (e.g., deleted or not checked out)
            const diffMatch = context.diffFiles.find((d) => d.filename === file);
            if (diffMatch?.patch) {
              readResults.push({ file, content: diffMatch.patch });
            }
          }
        }
        return {
          output: readResults,
          outputSummary: `Loaded ${readResults.length} source snapshots`,
        };
      },
    );

    const semgrepResult = await helpers.runStep<RunSemgrepOutput>(
      {
        actionType: 'tool_call',
        toolName: 'runSemgrep',
        inputSummary: `Running Semgrep security rules on ${targetFiles.length} files`,
      },
      async () => {
        const res = await this.toolRegistry.invoke<RunSemgrepOutput>(
          'runSemgrep',
          { files: targetFiles, config: 'auto' },
          toolCtx,
        );
        return {
          output: res,
          outputSummary: `Static scan (${res.available ? 'semgrep+heuristics' : 'heuristics'}) produced ${res.findings.length} candidate signals`,
        };
      },
    );

    if (fileContents.length === 0 && semgrepResult.findings.length === 0) {
      return [];
    }

    const userPrompt = this.buildTriagePrompt(context, fileContents, semgrepResult.findings);

    const triaged = await helpers.runStep<Finding[]>(
      {
        actionType: 'llm_call',
        toolName: this.llm.name,
        inputSummary: `Triaging ${semgrepResult.findings.length} static security signals across ${fileContents.length} files`,
        retryable: true,
        maxRetries: 2,
        requiresTokenBudget: true,
      },
      async () => {
        const response = await this.llm.generateJSON({
          systemPrompt: SECURITY_SYSTEM_PROMPT,
          userPrompt,
          schema: SecurityTriageResponseSchema,
          modelTier: 'reasoning',
          temperature: 0.1,
        });

        const validFiles = new Set(targetFiles);
        const normalized: Finding[] = [];
        for (const item of response.data.findings) {
          if (!validFiles.has(item.file)) continue;
          normalized.push(
            FindingSchema.parse({
              file: item.file,
              line: item.line,
              ...(item.endLine !== undefined ? { endLine: item.endLine } : {}),
              severity: item.severity,
              category: 'security',
              message: item.message,
              confidence: item.confidence,
              evidence: item.evidence,
              ...(item.suggestedFix !== undefined ? { suggestedFix: item.suggestedFix } : {}),
              ...(item.ruleId !== undefined ? { ruleId: item.ruleId } : {}),
              agent: 'security',
            }),
          );
        }

        return {
          output: normalized,
          outputSummary: `Confirmed ${normalized.length} security findings`,
          tokenUsage: response.usage,
        };
      },
    );

    return triaged;
  }

  private buildTriagePrompt(
    context: AgentExecutionContext,
    files: Array<{ file: string; content: string }>,
    staticSignals: SemgrepRawFinding[],
  ): string {
    const numberedFiles = files
      .map((f) => {
        const numbered = f.content
          .replace(/\r\n/g, '\n')
          .split('\n')
          .slice(0, 200)
          .map((line, i) => `${i + 1}: ${line}`)
          .join('\n');
        return `### File: ${f.file}\n\`\`\`\n${numbered}\n\`\`\``;
      })
      .join('\n\n');

    const signalsText =
      staticSignals.length > 0
        ? JSON.stringify(staticSignals, null, 2)
        : '[] (No static rule matches; inspect code directly for missing auth checks or logic vulnerabilities.)';

    return [
      `Repository: ${context.repoFullName}`,
      `PR #${context.prNumber}`,
      '',
      'Static scanner signals:',
      signalsText,
      '',
      'Target files (1-indexed line numbers):',
      numberedFiles,
    ].join('\n');
  }
}
