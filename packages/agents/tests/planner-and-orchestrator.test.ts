import { describe, expect, it, vi } from 'vitest';
import {
  type Agent,
  type AgentStepEvent,
  createLogger,
  type Finding,
  parsePullRequestFiles,
  type ReviewPlan,
} from '@reviewmesh/shared';
import { PlannerAgent } from '../src/agents/planner-agent.js';
import { ReviewOrchestrator } from '../src/core/orchestrator.js';
import type { LLMJsonRequest, LLMJsonResponse, LLMProvider } from '../src/llm/llm-provider.js';

function createMockLLM(planPayload: ReviewPlan): LLMProvider {
  return {
    name: 'mock-gemini',
    generateJSON: <T>(request: LLMJsonRequest<T>): Promise<LLMJsonResponse<T>> => {
      const data = request.schema.parse(planPayload);
      return Promise.resolve({
        data,
        rawText: JSON.stringify(data),
        usage: { promptTokens: 200, completionTokens: 80, totalTokens: 280 },
        model: 'gemini-2.5-flash',
        attempts: 1,
      });
    },
  };
}

function sampleDiffFiles() {
  return parsePullRequestFiles([
    {
      filename: 'src/routes/login.ts',
      status: 'modified',
      additions: 3,
      deletions: 1,
      patch:
        '@@ -10,2 +10,4 @@\n-const q = "SELECT 1";\n+const q = "SELECT * FROM users WHERE email=" + email;\n+return db.query(q);\n',
    },
    {
      filename: 'src/utils/format.ts',
      status: 'modified',
      additions: 1,
      deletions: 0,
      patch: '@@ -1,1 +1,2 @@\n export const ok = 1;\n+export const two = 2;\n',
    },
  ]).files;
}

describe('PlannerAgent & ReviewOrchestrator', () => {
  it('filters hallucinated files and disabled agents from LLM plan', async () => {
    const llm = createMockLLM({
      summary: 'Auth SQL risk in login route',
      riskLevel: 'high',
      tasks: [
        {
          agent: 'security',
          files: ['src/routes/login.ts', 'src/does-not-exist.ts'],
          priority: 'high',
          rationale: 'SQL concatenation detected',
        },
        {
          agent: 'style',
          files: ['src/utils/format.ts'],
          priority: 'low',
          rationale: 'Check conventions',
        },
      ],
    });

    const planner = new PlannerAgent({ llm });
    const plan = await planner.createPlan({
      traceId: 'trace-plan-1',
      runId: 'run-1',
      repoFullName: 'octocat/demo',
      workspacePath: process.cwd(),
      prNumber: 9,
      headSha: 'abc1234',
      baseSha: '0000000',
      diffFiles: sampleDiffFiles(),
      settings: {
        enabledAgents: ['security', 'performance'], // style is disabled!
        severityThreshold: 'low',
        autoFixEnabled: true,
        maxFixAttempts: 3,
      },
      logger: createLogger({ service: 'planner-test', level: 'silent', pretty: false }),
    });

    expect(plan.riskLevel).toBe('high');
    expect(plan.tasks).toEqual([
      {
        agent: 'security',
        files: ['src/routes/login.ts'],
        priority: 'high',
        rationale: 'SQL concatenation detected',
      },
    ]);
  });

  it('skips LLM call when PR only changes lockfiles/binaries', async () => {
    const generateJSON = vi.fn();
    const llm: LLMProvider = {
      name: 'spy-llm',
      generateJSON,
    };

    const planner = new PlannerAgent({ llm });
    const lockfileDiff = parsePullRequestFiles([
      {
        filename: 'pnpm-lock.yaml',
        status: 'modified',
        additions: 100,
        deletions: 50,
        patch: '@@ -1 +1 @@\n+x\n',
      },
    ]).files;

    const plan = await planner.createPlan({
      traceId: 'trace-skip',
      runId: 'run-2',
      repoFullName: 'octocat/demo',
      workspacePath: process.cwd(),
      prNumber: 10,
      headSha: 'abc1234',
      baseSha: '0000000',
      diffFiles: lockfileDiff,
      settings: {
        enabledAgents: ['security', 'performance', 'test', 'style'],
        severityThreshold: 'low',
        autoFixEnabled: true,
        maxFixAttempts: 3,
      },
      logger: createLogger({ service: 'planner-test', level: 'silent', pretty: false }),
    });

    expect(generateJSON).not.toHaveBeenCalled();
    expect(plan.skipReason).toBe('no_reviewable_files');
    expect(plan.tasks).toEqual([]);
  });

  it('executes specialists in parallel and tolerates partial failures via Promise.allSettled', async () => {
    const llm = createMockLLM({
      summary: 'Review auth and formatting',
      riskLevel: 'high',
      tasks: [
        {
          agent: 'security',
          files: ['src/routes/login.ts'],
          priority: 'high',
          rationale: 'Inspect SQL query',
        },
        {
          agent: 'performance',
          files: ['src/routes/login.ts'],
          priority: 'medium',
          rationale: 'Check query complexity',
        },
        {
          agent: 'style',
          files: ['src/utils/format.ts'],
          priority: 'low',
          rationale: 'Check style',
        },
      ],
    });

    const securityFinding: Finding = {
      file: 'src/routes/login.ts',
      line: 11,
      severity: 'critical',
      category: 'security',
      message: 'SQL injection vulnerability',
      confidence: 0.95,
      evidence: 'String concatenation in SELECT query',
    };

    const securityAgent: Agent = {
      name: 'security',
      run: () => Promise.resolve([securityFinding]),
    };

    const crashingPerformanceAgent: Agent = {
      name: 'performance',
      run: () => Promise.reject(new Error('AST parser crashed')),
    };

    const steps: AgentStepEvent[] = [];
    const orchestrator = new ReviewOrchestrator({
      planner: new PlannerAgent({ llm }),
      specialists: {
        security: securityAgent,
        performance: crashingPerformanceAgent,
        // style intentionally unregistered -> recorded as skipped
      },
    });

    const result = await orchestrator.runReview({
      traceId: 'trace-orch-1',
      runId: 'run-3',
      repoFullName: 'octocat/demo',
      workspacePath: process.cwd(),
      prNumber: 11,
      headSha: 'abc1234',
      baseSha: '0000000',
      diffFiles: sampleDiffFiles(),
      settings: {
        enabledAgents: ['security', 'performance', 'style'],
        severityThreshold: 'low',
        autoFixEnabled: true,
        maxFixAttempts: 3,
      },
      logger: createLogger({ service: 'orch-test', level: 'silent', pretty: false }),
      onStep: (event) => {
        steps.push(event);
      },
    });

    expect(result.status).toBe('partial');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.agent).toBe('security');
    expect(result.failedAgents).toEqual([{ agent: 'performance', error: 'AST parser crashed' }]);
    expect(result.skippedAgents).toEqual(['style']);
    expect(result.tokenUsage.totalTokens).toBe(280);
    expect(steps.some((s) => s.agent === 'style' && s.status === 'skipped')).toBe(true);
  });
});
