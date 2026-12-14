import { describe, expect, it } from 'vitest';
import { type AgentStepEvent, createLogger, type Finding } from '@reviewmesh/shared';
import {
  type AgentExecutionContext,
  type AgentExecutionHelpers,
  AgentStepLimitError,
  AgentStepTimeoutError,
  BaseAgent,
} from '../src/core/base-agent.js';
import { TokenBudgetExceededError, TokenBudgetTracker } from '../src/llm/llm-provider.js';

function makeContext(overrides?: Partial<AgentExecutionContext>): AgentExecutionContext {
  return {
    traceId: 'trace-1',
    runId: 'run-1',
    repoFullName: 'octocat/demo',
    workspacePath: process.cwd(),
    prNumber: 1,
    headSha: 'abc1234',
    baseSha: '0000000',
    diffFiles: [],
    settings: {
      enabledAgents: ['security', 'performance', 'test', 'style'],
      severityThreshold: 'low',
      autoFixEnabled: true,
      maxFixAttempts: 3,
    },
    logger: createLogger({ service: 'agent-test', level: 'silent', pretty: false }),
    ...overrides,
  };
}

class MultiStepTestAgent extends BaseAgent {
  public readonly name = 'security' as const;
  private readonly stepsToRun: number;
  private readonly delayMs: number;
  private readonly tokensPerStep: number;

  constructor(opts: {
    stepsToRun: number;
    delayMs?: number;
    tokensPerStep?: number;
    maxSteps?: number;
    stepTimeoutMs?: number;
  }) {
    super({
      defaultMaxSteps: opts.maxSteps ?? 6,
      defaultStepTimeoutMs: opts.stepTimeoutMs ?? 5000,
      defaultRetryBaseDelayMs: 1,
    });
    this.stepsToRun = opts.stepsToRun;
    this.delayMs = opts.delayMs ?? 0;
    this.tokensPerStep = opts.tokensPerStep ?? 0;
  }

  protected async execute(helpers: AgentExecutionHelpers): Promise<Finding[]> {
    for (let i = 1; i <= this.stepsToRun; i += 1) {
      await helpers.runStep(
        {
          actionType: 'llm_call',
          toolName: 'mock',
          requiresTokenBudget: this.tokensPerStep > 0,
        },
        async () => {
          if (this.delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, this.delayMs));
          }
          return {
            output: true,
            outputSummary: `step-${i}`,
            tokensUsed: this.tokensPerStep,
          };
        },
      );
    }
    return [];
  }
}

describe('BaseAgent', () => {
  it('records running and completed AgentStep events for each step', async () => {
    const events: AgentStepEvent[] = [];
    const agent = new MultiStepTestAgent({ stepsToRun: 2, tokensPerStep: 50 });

    await agent.run(
      makeContext({
        onStep: (event) => {
          events.push(event);
        },
      }),
    );

    expect(events).toHaveLength(4);
    expect(events.map((e) => `${e.stepNumber}:${e.status}`)).toEqual([
      '1:running',
      '1:completed',
      '2:running',
      '2:completed',
    ]);
    expect(events[1]?.tokensUsed).toBe(50);
  });

  it('enforces MAX_STEP_LIMIT with AgentStepLimitError', async () => {
    const agent = new MultiStepTestAgent({ stepsToRun: 4, maxSteps: 2 });
    await expect(agent.run(makeContext())).rejects.toThrow(AgentStepLimitError);
  });

  it('enforces per-step timeout with AgentStepTimeoutError', async () => {
    const events: AgentStepEvent[] = [];
    const agent = new MultiStepTestAgent({
      stepsToRun: 1,
      delayMs: 150,
      stepTimeoutMs: 25,
    });

    await expect(
      agent.run(
        makeContext({
          onStep: (event) => {
            events.push(event);
          },
        }),
      ),
    ).rejects.toThrow(AgentStepTimeoutError);

    expect(events[1]?.status).toBe('failed');
    expect(events[1]?.error).toContain('timed out');
  });

  it('enforces TokenBudgetTracker limits across steps', async () => {
    const budgetTracker = new TokenBudgetTracker(100);
    const agent = new MultiStepTestAgent({ stepsToRun: 3, tokensPerStep: 60 });

    await expect(agent.run(makeContext({ budgetTracker }))).rejects.toThrow(
      TokenBudgetExceededError,
    );
    expect(budgetTracker.snapshot().totalTokens).toBe(120);
  });
});
