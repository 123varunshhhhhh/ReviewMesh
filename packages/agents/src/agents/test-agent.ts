import { type AgentName, type Finding, FindingSchema } from '@reviewmesh/shared';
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

export interface TestAgentOptions extends BaseAgentConfig {
  llm: LLMProvider;
  toolRegistry?: ToolRegistry;
  sandboxAdapter?: ToolAdapters['runInSandbox'];
  maxExploitsPerRun?: number;
}

const UnitTestPlanSchema = z.object({
  tests: z.array(
    z.object({
      targetFile: z.string().min(1),
      testFilePath: z.string().min(1),
      testCode: z.string().min(1),
      summary: z.string().min(1),
    }),
  ),
});

const ExploitTestPlanSchema = z.object({
  testFilePath: z.string().min(1),
  testCode: z.string().min(1),
  exploitDescription: z.string().min(1),
});

const UNIT_TEST_SYSTEM_PROMPT = `You are the Test Agent in ReviewMesh, a senior TypeScript/Node test engineer.
Given changed PR source files, generate concise, self-contained Jest unit tests that exercise exported functions, edge cases, and error paths using local mocks (no external network or database required).
Rules:
- Import from the relative path to the target file.
- Use Jest globals (describe, it, expect, jest).
- Return strict JSON:
{
  "tests": [
    {
      "targetFile": "exact/target/file.ts",
      "testFilePath": "exact/target/__tests__/file.unit.test.ts",
      "testCode": "full Jest test source",
      "summary": "What edge cases this test covers"
    }
  ]
}`;

const EXPLOIT_SYSTEM_PROMPT = `You are the Exploit-Verification Test Agent in ReviewMesh.
Given a security finding and the vulnerable source file, write a self-contained Jest security regression test that passes a concrete exploit payload (e.g. SQLi "' OR '1'='1", command injection "; id", path traversal "../../etc/passwd", eval payload) with mocked DB/exec/fs stubs and ASSERTS that the code handles input safely (e.g. expect(capturedSql).not.toContain("' OR '1'='1")).
When the vulnerability is present, this test MUST FAIL on the assertion — proving the exploit succeeded — and PASS once patched.
Rules:
- Keep imports relative to the target file path.
- Never require live network or real databases; mock dependencies with jest.fn().
- Return strict JSON:
{
  "testFilePath": "__reviewmesh_exploit__.test.ts",
  "testCode": "full Jest exploit verification test",
  "exploitDescription": "How the crafted payload triggers the vulnerability"
}`;

export class TestAgent extends BaseAgent {
  public readonly name: AgentName = 'test';
  private readonly llm: LLMProvider;
  private readonly toolRegistry: ToolRegistry;
  private readonly maxExploitsPerRun: number;

  constructor(options: TestAgentOptions) {
    super(options);
    this.llm = options.llm;
    this.maxExploitsPerRun = options.maxExploitsPerRun ?? 3;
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
    const targetFiles = (
      context.targetFiles && context.targetFiles.length > 0
        ? context.targetFiles
        : context.diffFiles.map((f) => f.filename)
    ).filter((file) => /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(file));

    const toolCtx = {
      workspacePath: context.workspacePath,
      logger: context.logger,
      traceId: context.traceId,
    };

    const sourceMap = new Map<string, string>();
    if (targetFiles.length > 0) {
      await helpers.runStep<number>(
        {
          actionType: 'tool_call',
          toolName: 'readFile',
          inputSummary: `Loading ${targetFiles.length} target files for test generation`,
        },
        async () => {
          for (const file of targetFiles.slice(0, 8)) {
            try {
              const read = await this.toolRegistry.invoke<ReadFileOutput>(
                'readFile',
                { path: file, maxBytes: 32_768 },
                toolCtx,
              );
              sourceMap.set(file, read.content);
            } catch {
              const diffFile = context.diffFiles.find((d) => d.filename === file);
              if (diffFile?.patch) {
                sourceMap.set(file, diffFile.patch);
              }
            }
          }
          return {
            output: sourceMap.size,
            outputSummary: `Loaded ${sourceMap.size} source files`,
          };
        },
      );
    }

    const generatedFindings: Finding[] = [];

    // 1. Unit test generation + sandbox execution for changed files
    if (sourceMap.size > 0) {
      const unitPlan = await helpers.runStep(
        {
          actionType: 'llm_call',
          toolName: this.llm.name,
          inputSummary: `Generating Jest unit tests for ${sourceMap.size} changed files`,
          retryable: true,
          maxRetries: 2,
          requiresTokenBudget: true,
        },
        async () => {
          const filesPrompt = Array.from(sourceMap.entries())
            .map(
              ([file, content]) => `### File: ${file}\n\`\`\`ts\n${content.slice(0, 3500)}\n\`\`\``,
            )
            .join('\n\n');
          const res = await this.llm.generateJSON({
            systemPrompt: UNIT_TEST_SYSTEM_PROMPT,
            userPrompt: `Repository: ${context.repoFullName}\nPR #${context.prNumber}\n\n${filesPrompt}`,
            schema: UnitTestPlanSchema,
            modelTier: 'fast',
            temperature: 0.1,
          });
          return {
            output: res.data,
            outputSummary: `Generated ${res.data.tests.length} unit test suites`,
            tokenUsage: res.usage,
          };
        },
      );

      if (unitPlan.tests.length > 0) {
        const sandboxFiles: Record<string, string> = {
          'jest.config.cjs': buildSandboxJestConfig(),
        };
        for (const [file, content] of sourceMap.entries()) {
          sandboxFiles[file] = content;
        }
        const testPaths: string[] = [];
        for (const t of unitPlan.tests.slice(0, 4)) {
          sandboxFiles[t.testFilePath] = t.testCode;
          testPaths.push(t.testFilePath);
        }

        const unitOutcome = await helpers.runStep<RunInSandboxOutput>(
          {
            actionType: 'verify',
            toolName: 'runInSandbox',
            inputSummary: `Running ${testPaths.length} generated Jest test suite(s) in Docker sandbox`,
          },
          async () => {
            const out = await this.toolRegistry.invoke<RunInSandboxOutput>(
              'runInSandbox',
              {
                command: buildJestCommand(testPaths),
                files: sandboxFiles,
                timeoutMs: 30_000,
              },
              toolCtx,
            );
            const summary = parseJestSandboxResult(out);
            return {
              output: out,
              outputSummary: `Jest unit tests: ${summary.numPassedTests}/${summary.numTotalTests} passed`,
            };
          },
        );

        const parsedUnit = parseJestSandboxResult(unitOutcome);
        if (
          !parsedUnit.success &&
          parsedUnit.numFailedTests > 0 &&
          isExploitReproduced(parsedUnit)
        ) {
          const firstTarget = unitPlan.tests[0]?.targetFile ?? targetFiles[0] ?? 'unknown';
          const failureSnippet =
            parsedUnit.rawFailureDetails[0]?.slice(0, 300) ?? 'Generated unit test failed';
          generatedFindings.push(
            FindingSchema.parse({
              file: firstTarget,
              line: 1,
              severity: 'medium',
              category: 'testing',
              message: `Generated unit tests exposed failing behavior (${parsedUnit.numFailedTests}/${parsedUnit.numTotalTests} failed)`,
              confidence: 0.85,
              evidence: failureSnippet,
              agent: 'test',
              verified: true,
              exploitOutput: failureSnippet,
            }),
          );
        }
      }
    }

    // 2. Exploit-verification mode for candidate security findings
    // Reserve 2 steps per candidate (generate + runInSandbox) while staying inside maxSteps
    const maxSteps = context.maxSteps ?? 10;
    const stepsUsedSoFar = sourceMap.size > 0 ? 3 : 0;
    const affordableExploits = Math.max(0, Math.floor((maxSteps - stepsUsedSoFar) / 2));
    const exploitCap = Math.min(this.maxExploitsPerRun, affordableExploits);

    const securityCandidates = (context.priorFindings ?? [])
      .filter((f) => f.category === 'security' && !f.verified)
      .slice(0, exploitCap);

    for (const candidate of securityCandidates) {
      // Load file if it wasn't part of targetFiles
      let sourceContent = sourceMap.get(candidate.file);
      if (sourceContent === undefined) {
        try {
          const read = await this.toolRegistry.invoke<ReadFileOutput>(
            'readFile',
            { path: candidate.file, maxBytes: 32_768 },
            toolCtx,
          );
          sourceContent = read.content;
        } catch {
          continue;
        }
      }

      const exploitPlan = await helpers.runStep(
        {
          actionType: 'llm_call',
          toolName: this.llm.name,
          inputSummary: `Generating exploit verification test for ${candidate.file}:${candidate.line}`,
          retryable: true,
          maxRetries: 2,
          requiresTokenBudget: true,
        },
        async () => {
          const res = await this.llm.generateJSON({
            systemPrompt: EXPLOIT_SYSTEM_PROMPT,
            userPrompt: [
              `Target file: ${candidate.file}`,
              `Line: ${candidate.line}`,
              `Severity: ${candidate.severity}`,
              `Vulnerability: ${candidate.message}`,
              `Evidence: ${candidate.evidence}`,
              '',
              `Source code:\n\`\`\`ts\n${sourceContent.slice(0, 4000)}\n\`\`\``,
            ].join('\n'),
            schema: ExploitTestPlanSchema,
            modelTier: 'reasoning',
            temperature: 0.1,
          });
          return {
            output: res.data,
            outputSummary: `Generated exploit test ${res.data.testFilePath}`,
            tokenUsage: res.usage,
          };
        },
      );

      const sandboxOut = await helpers.runStep<RunInSandboxOutput>(
        {
          actionType: 'verify',
          toolName: 'runInSandbox',
          inputSummary: `Executing exploit proof test for ${candidate.file}:${candidate.line}`,
        },
        async () => {
          const out = await this.toolRegistry.invoke<RunInSandboxOutput>(
            'runInSandbox',
            {
              command: buildJestCommand([exploitPlan.testFilePath]),
              files: {
                'jest.config.cjs': buildSandboxJestConfig(),
                [candidate.file]: sourceContent,
                [exploitPlan.testFilePath]: exploitPlan.testCode,
              },
              timeoutMs: 30_000,
            },
            toolCtx,
          );
          const summary = parseJestSandboxResult(out);
          const reproduced = isExploitReproduced(summary);
          return {
            output: out,
            outputSummary: reproduced
              ? `Exploit reproduced! (${summary.numFailedTests} failed assertion)`
              : `Exploit not reproduced (exitCode=${out.exitCode})`,
          };
        },
      );

      const parsedExploit = parseJestSandboxResult(sandboxOut);
      if (isExploitReproduced(parsedExploit)) {
        const failureReason =
          parsedExploit.rawFailureDetails[0]?.slice(0, 400) ?? exploitPlan.exploitDescription;
        generatedFindings.push(
          FindingSchema.parse({
            ...candidate,
            confidence: Math.max(candidate.confidence, 0.96),
            verified: true,
            exploitTestCode: exploitPlan.testCode,
            exploitOutput: `Verified by exploit test: ${failureReason}`,
          }),
        );
      }
    }

    return generatedFindings;
  }
}
