import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger, type Finding, parsePullRequestFiles } from '@reviewmesh/shared';
import { PlannerAgent } from '../src/agents/planner-agent.js';
import { SecurityAgent } from '../src/agents/security-agent.js';
import { TestAgent } from '../src/agents/test-agent.js';
import { ReviewOrchestrator } from '../src/core/orchestrator.js';
import type { LLMJsonRequest, LLMJsonResponse, LLMProvider } from '../src/llm/llm-provider.js';
import { isExploitReproduced, parseJestSandboxResult } from '../src/sandbox/test-runner.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })));
  tempDirs.length = 0;
});

function createMultiModalMockLlm(): LLMProvider {
  return {
    name: 'mock-phase5-llm',
    generateJSON: <T>(request: LLMJsonRequest<T>): Promise<LLMJsonResponse<T>> => {
      let payload: unknown;
      if (request.systemPrompt.includes('Planner')) {
        payload = {
          summary: 'Security-critical login route change',
          riskLevel: 'high',
          tasks: [
            {
              agent: 'security',
              files: ['src/login.ts'],
              priority: 'high',
              rationale: 'Inspect SQL concatenation',
            },
            {
              agent: 'test',
              files: ['src/login.ts'],
              priority: 'high',
              rationale: 'Generate unit and exploit verification tests',
            },
          ],
        };
      } else if (request.systemPrompt.includes('Security Agent')) {
        payload = {
          findings: [
            {
              file: 'src/login.ts',
              line: 3,
              severity: 'critical',
              message: 'SQL injection via email string concatenation',
              confidence: 0.9,
              evidence: 'db.query("SELECT * FROM users WHERE email = \'" + email + "\'")',
              suggestedFix: 'Use parameterized query placeholders',
            },
          ],
        };
      } else if (request.systemPrompt.includes('Exploit-Verification')) {
        payload = {
          testFilePath: '__reviewmesh_exploit__.test.ts',
          testCode: `import { login } from './src/login';
test('blocks SQL injection payload', async () => {
  const executed: string[] = [];
  await login({ query: async (sql: string) => { executed.push(sql); return []; } }, "' OR '1'='1");
  expect(executed[0]).not.toContain("' OR '1'='1");
});`,
          exploitDescription: "Injected `' OR '1'='1` directly into raw SQL string",
        };
      } else {
        payload = {
          tests: [
            {
              targetFile: 'src/login.ts',
              testFilePath: 'src/__tests__/login.unit.test.ts',
              testCode: `import { login } from '../login';
test('returns null when no rows', async () => {
  const res = await login({ query: async () => [] }, 'a@b.com');
  expect(res).toBeNull();
});`,
              summary: 'Covers empty user lookup result',
            },
          ],
        };
      }

      const data = request.schema.parse(payload);
      return Promise.resolve({
        data,
        rawText: JSON.stringify(data),
        usage: { promptTokens: 100, completionTokens: 60, totalTokens: 160 },
        model: 'mock-gemini',
        attempts: 1,
      });
    },
  };
}

describe('Jest TestRunner parser & exploit reproduction logic', () => {
  it('recognizes assertion failure in Jest JSON as exploit reproduction while rejecting syntax errors', () => {
    const reproducedOut = parseJestSandboxResult({
      exitCode: 1,
      timedOut: false,
      durationMs: 420,
      stderr: '',
      stdout: JSON.stringify({
        success: false,
        numTotalTests: 1,
        numPassedTests: 0,
        numFailedTests: 1,
        testResults: [
          {
            status: 'failed',
            assertionResults: [
              {
                title: 'blocks SQL injection payload',
                fullName: 'blocks SQL injection payload',
                status: 'failed',
                failureMessages: [
                  "Error: expect(received).not.toContain(expected)\nExpected substring: not \"' OR '1'='1\"\nReceived string: \"SELECT * FROM users WHERE email = '' OR '1'='1'\"",
                ],
              },
            ],
          },
        ],
      }),
    });
    expect(isExploitReproduced(reproducedOut)).toBe(true);

    const syntaxErrorOut = parseJestSandboxResult({
      exitCode: 1,
      timedOut: false,
      durationMs: 200,
      stderr: '',
      stdout: JSON.stringify({
        success: false,
        numTotalTests: 0,
        numPassedTests: 0,
        numFailedTests: 0,
        testResults: [
          {
            status: 'failed',
            message: 'SyntaxError: Unexpected token',
            assertionResults: [],
          },
        ],
      }),
    });
    expect(isExploitReproduced(syntaxErrorOut)).toBe(false);

    const timeoutOut = parseJestSandboxResult({
      exitCode: 137,
      timedOut: true,
      durationMs: 30000,
      stdout: '',
      stderr: 'Execution timed out',
    });
    expect(isExploitReproduced(timeoutOut)).toBe(false);
  });
});

describe('TestAgent & Stage 2 exploit-verification orchestration', () => {
  it('marks SQL-injection finding verified: true when exploit test reproduces in sandbox', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rm-test-agent-'));
    tempDirs.push(dir);
    await fs.mkdir(path.join(dir, 'src'), { recursive: true });
    await fs.writeFile(
      path.join(dir, 'src', 'login.ts'),
      `export async function login(db: { query: (sql: string) => Promise<unknown[]> }, email: string) {\n  const rows = await db.query("SELECT * FROM users WHERE email = '" + email + "'");\n  return rows[0] ?? null;\n}\n`,
      'utf8',
    );

    const llm = createMultiModalMockLlm();

    const sandboxAdapter = (input: {
      command: string[];
      timeoutMs: number;
      files?: Record<string, string> | undefined;
    }) => {
      const isExploitRun = input.command.some((c) => c.includes('exploit'));
      if (isExploitRun) {
        return Promise.resolve({
          exitCode: 1,
          timedOut: false,
          durationMs: 380,
          stderr: '',
          stdout: JSON.stringify({
            success: false,
            numTotalTests: 1,
            numPassedTests: 0,
            numFailedTests: 1,
            testResults: [
              {
                status: 'failed',
                assertionResults: [
                  {
                    title: 'blocks SQL injection payload',
                    fullName: 'blocks SQL injection payload',
                    status: 'failed',
                    failureMessages: [
                      "Expected substring: not \"' OR '1'='1\"\nReceived string: \"SELECT * FROM users WHERE email = '' OR '1'='1'\"",
                    ],
                  },
                ],
              },
            ],
          }),
        });
      }

      // Unit test pass
      return Promise.resolve({
        exitCode: 0,
        timedOut: false,
        durationMs: 310,
        stderr: '',
        stdout: JSON.stringify({
          success: true,
          numTotalTests: 1,
          numPassedTests: 1,
          numFailedTests: 0,
          testResults: [
            {
              status: 'passed',
              assertionResults: [
                {
                  title: 'returns null when no rows',
                  fullName: 'returns null when no rows',
                  status: 'passed',
                  failureMessages: [],
                },
              ],
            },
          ],
        }),
      });
    };
    const orchestrator = new ReviewOrchestrator({
      planner: new PlannerAgent({ llm }),
      specialists: {
        security: new SecurityAgent({ llm }),
        test: new TestAgent({ llm, sandboxAdapter }),
      },
    });

    const result = await orchestrator.runReview({
      traceId: 'trace-phase5',
      runId: 'run-phase5',
      repoFullName: 'octocat/demo',
      workspacePath: dir,
      prNumber: 15,
      headSha: 'abc1234',
      baseSha: '0000000',
      diffFiles: parsePullRequestFiles([
        {
          filename: 'src/login.ts',
          status: 'added',
          additions: 4,
          deletions: 0,
          patch: '@@ -0,0 +1,4 @@\n+export async function login() {}\n',
        },
      ]).files,
      settings: {
        enabledAgents: ['security', 'test'],
        severityThreshold: 'low',
        autoFixEnabled: true,
        maxFixAttempts: 3,
      },
      logger: createLogger({ service: 'phase5-test', level: 'silent', pretty: false }),
    });

    expect(result.status).toBe('completed');
    expect(result.findings).toHaveLength(1);
    const sqli: Finding | undefined = result.findings[0];
    expect(sqli?.category).toBe('security');
    expect(sqli?.verified).toBe(true);
    expect(sqli?.confidence).toBeGreaterThanOrEqual(0.96);
    expect(sqli?.exploitOutput).toContain('Verified by exploit test');
    expect(sqli?.exploitTestCode).toContain("' OR '1'='1");
  });
});
