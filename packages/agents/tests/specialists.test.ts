import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type AgentStepEvent,
  createLogger,
  type Finding,
  parsePullRequestFiles,
} from '@reviewmesh/shared';
import { PerformanceAgent } from '../src/agents/performance-agent.js';
import { SecurityAgent } from '../src/agents/security-agent.js';
import { StyleAgent } from '../src/agents/style-agent.js';
import type { LLMJsonRequest, LLMJsonResponse, LLMProvider } from '../src/llm/llm-provider.js';
import { analyzePerformanceAst } from '../src/tools/ast-analyzer.js';
import { runControlledESLint } from '../src/tools/eslint-runner.js';
import {
  cosineSimilarity,
  LocalHashEmbeddingProvider,
  RepoStyleRagService,
} from '../src/tools/rag-indexer.js';
import { runSecurityHeuristics } from '../src/tools/semgrep-runner.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })));
  tempDirs.length = 0;
});

function createSpyLlm(responder: (prompt: string) => unknown): LLMProvider {
  return {
    name: 'mock-specialist-llm',
    generateJSON: <T>(request: LLMJsonRequest<T>): Promise<LLMJsonResponse<T>> => {
      const payload = responder(request.userPrompt);
      const data = request.schema.parse(payload);
      return Promise.resolve({
        data,
        rawText: JSON.stringify(data),
        usage: { promptTokens: 150, completionTokens: 60, totalTokens: 210 },
        model: 'gemini-2.5-flash',
        attempts: 1,
      });
    },
  };
}

describe('SecurityAgent & security heuristics', () => {
  it('detects SQLi, hardcoded secrets, eval, and command injection and passes signals to LLM triage', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rm-sec-'));
    tempDirs.push(dir);
    await fs.mkdir(path.join(dir, 'src'), { recursive: true });
    await fs.writeFile(
      path.join(dir, 'src', 'auth.ts'),
      [
        'const jwtSecret = "hardcoded_prod_secret_123456";',
        'export function login(db: any, email: string) {',
        '  return db.query(`SELECT * FROM users WHERE email = "${email}"`);',
        '}',
      ].join('\n'),
      'utf8',
    );

    const heuristics = await runSecurityHeuristics(dir, ['src/auth.ts']);
    expect(heuristics.some((h) => h.ruleId.includes('hardcoded-secret'))).toBe(true);
    expect(heuristics.some((h) => h.ruleId.includes('sql-injection'))).toBe(true);

    let capturedPrompt = '';
    const agent = new SecurityAgent({
      llm: createSpyLlm((prompt) => {
        capturedPrompt = prompt;
        return {
          findings: [
            {
              file: 'src/auth.ts',
              line: 3,
              severity: 'critical',
              message: 'SQL injection via template interpolation',
              confidence: 0.96,
              evidence: 'db.query(`SELECT * FROM users WHERE email = "${email}"`)',
              suggestedFix: 'Use parameterized placeholders.',
              ruleId: 'reviewmesh.heuristic.sql-injection',
            },
            {
              file: 'src/nonexistent.ts',
              line: 1,
              severity: 'low',
              message: 'Hallucinated file should be filtered',
              confidence: 0.5,
              evidence: 'n/a',
            },
          ],
        };
      }),
    });

    const findings: Finding[] = await agent.run({
      traceId: 'trace-sec',
      runId: 'run-sec',
      repoFullName: 'octocat/demo',
      workspacePath: dir,
      prNumber: 1,
      headSha: 'abc1234',
      baseSha: '0000000',
      diffFiles: parsePullRequestFiles([
        {
          filename: 'src/auth.ts',
          status: 'modified',
          additions: 4,
          deletions: 0,
          patch: '@@ -1 +1,4 @@\n+x\n',
        },
      ]).files,
      targetFiles: ['src/auth.ts'],
      settings: {
        enabledAgents: ['security'],
        severityThreshold: 'low',
        autoFixEnabled: true,
        maxFixAttempts: 3,
      },
      logger: createLogger({ service: 'sec-test', level: 'silent', pretty: false }),
    });

    expect(capturedPrompt).toContain('hardcoded-secret');
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      file: 'src/auth.ts',
      line: 3,
      severity: 'critical',
      category: 'security',
      confidence: 0.96,
      agent: 'security',
    });
  });
});

describe('PerformanceAgent & ts-morph AST analyzer', () => {
  it('detects nested loops, N+1 await DB calls, sync I/O, unbounded find, and uncleaned setInterval', async () => {
    const code = [
      'import fs from "node:fs";',
      'export async function processOrders(orders: any[], db: any) {',
      '  const cfg = fs.readFileSync("/tmp/cfg.json", "utf8");',
      '  const all = await db.events.find({});',
      '  for (const o of orders) {',
      '    await db.users.findOne({ id: o.userId });',
      '    for (const tag of o.tags) {',
      '      if (tag === cfg) break;',
      '    }',
      '  }',
      '  setInterval(() => all.push(1), 1000);',
      '  return all;',
      '}',
    ].join('\n');

    const signals = analyzePerformanceAst([{ file: 'src/orders.ts', content: code }]);
    const patterns = new Set(signals.map((s) => s.pattern));

    expect(patterns.has('blocking-sync-io')).toBe(true);
    expect(patterns.has('unbounded-query')).toBe(true);
    expect(patterns.has('db-or-io-in-loop')).toBe(true);
    expect(patterns.has('nested-loop')).toBe(true);
    expect(patterns.has('potential-memory-leak')).toBe(true);

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rm-perf-'));
    tempDirs.push(dir);
    await fs.mkdir(path.join(dir, 'src'), { recursive: true });
    await fs.writeFile(path.join(dir, 'src', 'orders.ts'), code, 'utf8');

    const agent = new PerformanceAgent({
      llm: createSpyLlm((prompt) => {
        expect(prompt).toContain('db-or-io-in-loop');
        return {
          findings: [
            {
              file: 'src/orders.ts',
              line: 6,
              severity: 'high',
              message: 'N+1 DB query inside orders loop',
              confidence: 0.91,
              evidence: 'await db.users.findOne({ id: o.userId })',
              suggestedFix: 'Batch fetch users with $in before iterating orders.',
            },
          ],
        };
      }),
    });

    const findings = await agent.run({
      traceId: 'trace-perf',
      runId: 'run-perf',
      repoFullName: 'octocat/demo',
      workspacePath: dir,
      prNumber: 2,
      headSha: 'abc1234',
      baseSha: '0000000',
      diffFiles: [],
      targetFiles: ['src/orders.ts'],
      settings: {
        enabledAgents: ['performance'],
        severityThreshold: 'low',
        autoFixEnabled: true,
        maxFixAttempts: 3,
      },
      logger: createLogger({ service: 'perf-test', level: 'silent', pretty: false }),
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.category).toBe('performance');
    expect(findings[0]?.confidence).toBe(0.91);
  });
});

describe('StyleAgent, controlled ESLint & RAG indexer', () => {
  it('runs controlled ESLint without loading untrusted repo configs and retrieves RAG exemplars', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rm-style-'));
    tempDirs.push(dir);
    await fs.mkdir(path.join(dir, 'src', 'services'), { recursive: true });
    await fs.mkdir(path.join(dir, 'src', 'routes'), { recursive: true });

    // Malicious repo eslint config that MUST be ignored by overrideConfigFile: true
    await fs.writeFile(
      path.join(dir, 'eslint.config.mjs'),
      'throw new Error("UNTRUSTED REPO ESLINT CONFIG EXECUTED ON HOST!");',
      'utf8',
    );

    await fs.writeFile(
      path.join(dir, 'src', 'services', 'userService.ts'),
      'export async function fetchUserProfile(userId: string) { return { userId }; }\n',
      'utf8',
    );

    await fs.writeFile(
      path.join(dir, 'src', 'routes', 'badRoute.ts'),
      [
        'export function get_user_profile(user_id: string) {',
        '  var unusedTemp = 123;',
        '  if (user_id == "admin") { console.log("hit"); }',
        '  return user_id;',
        '}',
      ].join('\n'),
      'utf8',
    );

    const logger = createLogger({ service: 'style-test', level: 'silent', pretty: false });
    const eslintRes = await runControlledESLint(
      { files: ['src/routes/badRoute.ts'] },
      { workspacePath: dir, logger, traceId: 't1' },
    );

    expect(eslintRes.available).toBe(true);
    expect(eslintRes.messages.some((m) => m.ruleId === 'no-var')).toBe(true);
    expect(eslintRes.messages.some((m) => m.ruleId === 'eqeqeq')).toBe(true);
    expect(eslintRes.messages.some((m) => m.ruleId === '@typescript-eslint/no-unused-vars')).toBe(
      true,
    );

    // Verify cosine similarity + RAG retrieval
    const embedder = new LocalHashEmbeddingProvider();
    const [v1, v2] = await embedder.embed(['fetchUserProfile userId', 'fetchUserProfile userId']);
    expect(cosineSimilarity(v1 ?? [], v2 ?? [])).toBeCloseTo(1, 4);

    let promptSawExemplar = false;
    const styleAgent = new StyleAgent({
      llm: createSpyLlm((prompt) => {
        promptSawExemplar = prompt.includes('userService.ts') && prompt.includes('no-var');
        return {
          findings: [
            {
              file: 'src/routes/badRoute.ts',
              line: 1,
              severity: 'low',
              message:
                'Snake_case identifier get_user_profile drifts from repository camelCase convention',
              confidence: 0.87,
              evidence: 'Repo exemplar userService.ts uses camelCase fetchUserProfile',
              suggestedFix: 'Rename to getUserProfile(userId: string)',
            },
          ],
        };
      }),
      ragService: new RepoStyleRagService(),
    });

    const findings = await styleAgent.run({
      traceId: 'trace-style',
      runId: 'run-style',
      repoFullName: 'octocat/demo',
      workspacePath: dir,
      prNumber: 3,
      headSha: 'abc1234',
      baseSha: '0000000',
      diffFiles: [],
      targetFiles: ['src/routes/badRoute.ts'],
      settings: {
        enabledAgents: ['style'],
        severityThreshold: 'low',
        autoFixEnabled: true,
        maxFixAttempts: 3,
      },
      logger,
    });

    expect(promptSawExemplar).toBe(true);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.category).toBe('style');
  });
});

describe.each([
  { Agent: PerformanceAgent, category: 'performance', jsTool: 'astAnalyzer' },
  { Agent: StyleAgent, category: 'style', jsTool: 'runESLint' },
])('$category language coverage', ({ Agent, category, jsTool }) => {
  it('reviews Python from a numbered diff when the source snapshot is unavailable', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rm-python-specialist-'));
    tempDirs.push(dir);
    const file = 'app/tasks.py';
    const steps: AgentStepEvent[] = [];
    const agent = new Agent({
      llm: createSpyLlm((prompt) => {
        expect(prompt).toContain('42:     rows.sort()');
        return {
          findings: [
            {
              file,
              line: 42,
              severity: 'medium',
              message: 'Repeated sorting inside the loop',
              confidence: 0.9,
              evidence: 'rows.sort()',
            },
          ],
        };
      }),
    });
    const { files } = parsePullRequestFiles([
      {
        filename: file,
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch: '@@ -41,1 +41,2 @@\n for row in rows:\n+    rows.sort()\n',
      },
    ]);
    const result = await agent.run({
      runId: 'python-run',
      traceId: 'python-trace',
      repoFullName: 'example/demo',
      workspacePath: dir,
      prNumber: 1,
      headSha: 'head',
      baseSha: 'base',
      diffFiles: files,
      targetFiles: [file],
      settings: {
        enabledAgents: [],
        severityThreshold: 'low',
        autoFixEnabled: false,
        maxFixAttempts: 1,
      },
      logger: createLogger({ service: 'python-specialist-test', level: 'silent', pretty: false }),
      onStep: (step) => {
        steps.push(step);
      },
    });
    expect(result).toMatchObject([{ agent: category, category, file, line: 42 }]);
    expect(steps.map((step) => step.toolName)).not.toContain(jsTool);
    expect(steps.map((step) => step.toolName)).not.toContain('ragIndexer');
  });

  it('records an unsupported-language skip without calling the model', async () => {
    const steps: AgentStepEvent[] = [];
    const agent = new Agent({
      llm: createSpyLlm(() => {
        throw new Error('Unsupported files must not reach the model');
      }),
    });
    const result = await agent.run({
      runId: 'skip-run',
      traceId: 'skip-trace',
      repoFullName: 'example/demo',
      workspacePath: process.cwd(),
      prNumber: 1,
      headSha: 'head',
      baseSha: 'base',
      diffFiles: [],
      targetFiles: ['report.csv'],
      settings: {
        enabledAgents: [],
        severityThreshold: 'low',
        autoFixEnabled: false,
        maxFixAttempts: 1,
      },
      logger: createLogger({
        service: 'unsupported-specialist-test',
        level: 'silent',
        pretty: false,
      }),
      onStep: (step) => {
        steps.push(step);
      },
    });
    expect(result).toEqual([]);
    expect(steps).toMatchObject([
      { agent: category, status: 'skipped', stepNumber: 1, tokensUsed: 0 },
    ]);
    expect(steps[0]?.outputSummary).toContain('Unsupported language');
  });
});
