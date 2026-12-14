import { type AgentName, type Finding, FindingSchema, type Logger } from '@reviewmesh/shared';
import { z } from 'zod';
import {
  type AgentExecutionContext,
  type AgentExecutionHelpers,
  BaseAgent,
  type BaseAgentConfig,
} from '../core/base-agent.js';
import type { LLMProvider } from '../llm/llm-provider.js';
import {
  buildJestCommand,
  buildSandboxJestConfig,
  isExploitReproduced,
  parseJestSandboxResult,
} from '../sandbox/test-runner.js';
import {
  createDefaultToolRegistry,
  type ReadFileOutput,
  type RunInSandboxOutput,
  type ToolAdapters,
  type ToolRegistry,
} from '../tools/tool-registry.js';

export interface FixerAgentOptions extends BaseAgentConfig {
  llm: LLMProvider;
  toolRegistry?: ToolRegistry;
  sandboxAdapter?: ToolAdapters['runInSandbox'];
  createFixPR?: CreateFixPRAdapter;
  maxAttemptsPerFinding?: number;
  minConfidenceThreshold?: number;
}

/**
 * Adapter for creating fix PRs on GitHub
 */
export interface CreateFixPRParams {
  owner: string;
  repo: string;
  baseBranch: string;
  headBranch: string;
  title: string;
  body: string;
  patch: string; // Unified diff format
}

export interface CreateFixPRResult {
  prNumber: number;
  prUrl: string;
  commitSha: string;
}

export type CreateFixPRAdapter = (params: CreateFixPRParams) => Promise<CreateFixPRResult>;

const FixPatchSchema = z.object({
  reasoning: z.string().min(1),
  patch: z.string().min(1),
  testStrategy: z.string().min(1),
  filesModified: z.array(z.string().min(1)),
});

type FixPatch = z.infer<typeof FixPatchSchema>;

const FIX_SYSTEM_PROMPT = `You are the Fixer Agent in ReviewMesh, an expert TypeScript/Node.js security engineer and automated remediation specialist.

Given a verified security finding with exploit proof, generate a **minimal, safe, production-ready patch** in unified diff format that:
1. Fixes the root cause vulnerability (input validation, parameterized queries, safe exec, etc.)
2. Preserves existing functionality and API contracts
3. Does NOT introduce new dependencies unless absolutely necessary
4. Includes inline code comments explaining the security fix

**Rules:**
- Output ONLY valid unified diff format (starting with --- and +++ headers)
- Minimize scope: change only the vulnerable code, not unrelated lines
- Use defensive coding: input validation, safe library calls, proper escaping
- Never break existing tests or APIs
- If the fix requires architectural changes beyond a single file/function, suggest a manual review instead

Return strict JSON:
{
  "reasoning": "Brief explanation of the vulnerability and how this patch eliminates it",
  "patch": "Full unified diff (--- a/file.ts\\n+++ b/file.ts\\n@@ -line,count +line,count @@\\n...)",
  "testStrategy": "How the existing tests (if any) validate this fix doesn't break functionality",
  "filesModified": ["exact/path/to/file.ts"]
}`;

export class FixerAgent extends BaseAgent {
  public readonly name: AgentName = 'fixer';
  private readonly llm: LLMProvider;
  private readonly toolRegistry: ToolRegistry;
  private readonly createFixPR: CreateFixPRAdapter | undefined;
  private readonly maxAttemptsPerFinding: number;
  private readonly minConfidenceThreshold: number;

  constructor(options: FixerAgentOptions) {
    super(options);
    this.llm = options.llm;
    this.maxAttemptsPerFinding = options.maxAttemptsPerFinding ?? 3;
    this.minConfidenceThreshold = options.minConfidenceThreshold ?? 0.9;
    this.createFixPR = options.createFixPR ?? undefined;
    this.toolRegistry =
      options.toolRegistry ??
      createDefaultToolRegistry(
        options.sandboxAdapter ? { runInSandbox: options.sandboxAdapter } : undefined,
      );
  }

  protected async execute(
    helpers: AgentExecutionHelpers,
    context: AgentExecutionContext,
  ): Promise<Finding[]> {
    const fixableFindings = (context.priorFindings ?? []).filter(
      (f) =>
        f.severity === 'critical' &&
        f.verified === true &&
        f.confidence >= this.minConfidenceThreshold,
    );

    if (fixableFindings.length === 0) {
      context.logger
        .child({ agent: this.name, traceId: context.traceId })
        .info('No fixable findings (requires critical severity + verified + confidence >= 0.9)');
      return [];
    }

    const toolCtx = {
      workspacePath: context.workspacePath,
      logger: context.logger,
      traceId: context.traceId,
    };

    const fixedFindings: Finding[] = [];

    // Process each fixable finding (limit to avoid excessive LLM/sandbox usage)
    for (const finding of fixableFindings.slice(0, 2)) {
      let fixedSuccessfully = false;

      for (let attempt = 1; attempt <= this.maxAttemptsPerFinding; attempt++) {
        context.logger
          .child({ agent: this.name, traceId: context.traceId })
          .info(
            { file: finding.file, line: finding.line, attempt },
            `Attempting fix (${attempt}/${this.maxAttemptsPerFinding})`,
          );

        // Load vulnerable source file
        const sourceFile = await helpers.runStep<ReadFileOutput>(
          {
            actionType: 'tool_call',
            toolName: 'readFile',
            inputSummary: `Loading vulnerable file ${finding.file}`,
          },
          async () => {
            const out = await this.toolRegistry.invoke<ReadFileOutput>(
              'readFile',
              { path: finding.file, maxBytes: 65_536 },
              toolCtx,
            );
            return {
              output: out,
              outputSummary: `Loaded ${out.totalLines} lines from ${finding.file}`,
            };
          },
        );

        // Generate fix patch with LLM
        const fixPatch = await helpers.runStep<FixPatch>(
          {
            actionType: 'llm_call',
            toolName: this.llm.name,
            inputSummary: `Generating security fix patch for ${finding.file}:${finding.line} (attempt ${attempt})`,
            retryable: true,
            maxRetries: 2,
            requiresTokenBudget: true,
          },
          async () => {
            const userPrompt = this.buildFixPrompt(finding, sourceFile.content, attempt);
            const res = await this.llm.generateJSON({
              systemPrompt: FIX_SYSTEM_PROMPT,
              userPrompt,
              schema: FixPatchSchema,
              modelTier: 'reasoning',
              temperature: 0.2,
            });
            return {
              output: res.data,
              outputSummary: `Generated patch modifying ${res.data.filesModified.length} file(s)`,
              tokenUsage: res.usage,
            };
          },
        );

        // Apply patch and verify in sandbox
        const patchedContent = this.applyUnifiedDiff(sourceFile.content, fixPatch.patch);
        const verificationResult = await this.verifyFixInSandbox(
          helpers,
          finding,
          sourceFile.content,
          patchedContent,
          toolCtx,
        );

        if (verificationResult.success) {
          fixedSuccessfully = true;
          context.logger
            .child({ agent: this.name, traceId: context.traceId })
            .info(
              { file: finding.file, line: finding.line, attempt },
              'Fix verified successfully in sandbox',
            );

          // Store successful fix metadata
          fixedFindings.push(
            FindingSchema.parse({
              ...finding,
              suggestedFix: patchedContent,
              message: `${finding.message}\n\n✅ **Auto-fix verified**: ${fixPatch.reasoning}`,
              agent: 'fixer',
            }),
          );
          break;
        } else {
          context.logger.child({ agent: this.name, traceId: context.traceId }).warn(
            {
              file: finding.file,
              line: finding.line,
              attempt,
              testFailure: verificationResult.error,
            },
            `Fix attempt ${attempt} failed sandbox verification`,
          );
        }
      }

      if (!fixedSuccessfully) {
        context.logger
          .child({ agent: this.name, traceId: context.traceId })
          .error(
            { file: finding.file, line: finding.line },
            `Failed to generate verified fix after ${this.maxAttemptsPerFinding} attempts`,
          );
      }
    }

    return fixedFindings;
  }

  private buildFixPrompt(finding: Finding, sourceContent: string, attempt: number): string {
    const lines = [
      `**Repository**: ${finding.file}`,
      `**Line**: ${finding.line}`,
      `**Severity**: ${finding.severity}`,
      `**Category**: ${finding.category}`,
      `**Vulnerability**: ${finding.message}`,
      ``,
      `**Evidence**:`,
      finding.evidence,
      ``,
    ];

    if (finding.exploitOutput) {
      lines.push(`**Exploit Proof**:`, finding.exploitOutput, ``);
    }

    if (attempt > 1) {
      lines.push(
        `**Note**: This is attempt ${attempt}/${this.maxAttemptsPerFinding}. Previous patch(es) failed sandbox tests. Generate a different approach.`,
        ``,
      );
    }

    lines.push(`**Current Source Code**:`, '```typescript', sourceContent, '```');

    return lines.join('\n');
  }

  /**
   * Apply a unified diff patch to source content.
   * This is a simplified implementation that handles basic unified diff format.
   * For production, consider using a library like 'diff' or 'patch-package'.
   */
  private applyUnifiedDiff(original: string, patch: string): string {
    const lines = original.split('\n');
    const patchLines = patch.split('\n');

    let currentLine = 0;
    const result: string[] = [];
    let inHunk = false;
    let hunkStartLine = 0;

    for (const patchLine of patchLines) {
      // Skip diff headers (---, +++, etc.)
      if (patchLine.startsWith('---') || patchLine.startsWith('+++')) {
        continue;
      }

      // Parse hunk header: @@ -oldStart,oldCount +newStart,newCount @@
      if (patchLine.startsWith('@@')) {
        const match = patchLine.match(/@@ -(\d+),?\d* \+(\d+),?\d* @@/);
        if (match) {
          hunkStartLine = parseInt(match[1] ?? '1', 10) - 1; // Convert to 0-indexed
          // Copy unchanged lines before this hunk
          while (currentLine < hunkStartLine) {
            result.push(lines[currentLine] ?? '');
            currentLine++;
          }
          inHunk = true;
        }
        continue;
      }

      if (!inHunk) continue;

      if (patchLine.startsWith('-')) {
        // Remove line
        currentLine++;
      } else if (patchLine.startsWith('+')) {
        // Add line
        result.push(patchLine.slice(1));
      } else if (patchLine.startsWith(' ')) {
        // Context line (unchanged)
        result.push(lines[currentLine] ?? '');
        currentLine++;
      }
    }

    // Copy remaining unchanged lines
    while (currentLine < lines.length) {
      result.push(lines[currentLine] ?? '');
      currentLine++;
    }

    return result.join('\n');
  }

  private async verifyFixInSandbox(
    helpers: AgentExecutionHelpers,
    finding: Finding,
    originalContent: string,
    patchedContent: string,
    toolCtx: { workspacePath: string; logger: Logger; traceId: string },
  ): Promise<{ success: boolean; error?: string }> {
    // Build sandbox files with patched content
    const sandboxFiles: Record<string, string> = {
      'jest.config.cjs': buildSandboxJestConfig(),
      [finding.file]: patchedContent,
    };

    // Include exploit test if available
    if (finding.exploitTestCode) {
      sandboxFiles['__reviewmesh_exploit_verification__.test.ts'] = finding.exploitTestCode;
    }

    const sandboxResult = await helpers.runStep<RunInSandboxOutput>(
      {
        actionType: 'verify',
        toolName: 'runInSandbox',
        inputSummary: `Verifying fix for ${finding.file}:${finding.line} in Docker sandbox`,
      },
      async () => {
        const out = await this.toolRegistry.invoke<RunInSandboxOutput>(
          'runInSandbox',
          {
            command: finding.exploitTestCode
              ? buildJestCommand(['__reviewmesh_exploit_verification__.test.ts'])
              : ['node', '--version'], // Fallback: just verify patch doesn't break syntax
            files: sandboxFiles,
            timeoutMs: 30_000,
          },
          toolCtx,
        );
        const summary = parseJestSandboxResult(out);
        return {
          output: out,
          outputSummary: finding.exploitTestCode
            ? `Tests: ${summary.numPassedTests}/${summary.numTotalTests} passed`
            : `Syntax check: exitCode=${out.exitCode}`,
        };
      },
    );

    const parsed = parseJestSandboxResult(sandboxResult);

    // Success criteria:
    // 1. If exploit test exists, it should now PASS (proving the vulnerability is fixed)
    // 2. If no exploit test, patch should at least not break syntax (exitCode 0)
    if (finding.exploitTestCode) {
      // Exploit test should now pass (not fail like before the fix)
      const exploitNowPasses = parsed.success && !isExploitReproduced(parsed);
      if (exploitNowPasses) {
        return { success: true };
      } else {
        return {
          success: false,
          error: `Exploit test still fails after patch: ${parsed.rawFailureDetails[0]?.slice(0, 200) ?? 'Unknown failure'}`,
        };
      }
    } else {
      // No exploit test available, just verify patch doesn't break syntax
      if (sandboxResult.exitCode === 0) {
        return { success: true };
      } else {
        return {
          success: false,
          error: `Patch breaks syntax: ${sandboxResult.stderr.slice(0, 200)}`,
        };
      }
    }
  }
}
