import {
  type Agent,
  type AgentContext,
  type Finding,
  type ReviewPlan,
  type SpecialistAgentName,
  type TokenUsage,
  withTraceId,
} from '@reviewmesh/shared';
import type { AgentExecutionContext } from '../core/base-agent.js';
import { TokenBudgetTracker } from '../llm/llm-provider.js';
import type { PlannerAgent } from '../agents/planner-agent.js';

export interface FailedSpecialistResult {
  agent: SpecialistAgentName;
  error: string;
}

export interface OrchestrationResult {
  status: 'completed' | 'partial' | 'failed';
  plan: ReviewPlan;
  findings: Finding[];
  failedAgents: FailedSpecialistResult[];
  skippedAgents: SpecialistAgentName[];
  tokenUsage: TokenUsage & { limit: number };
  durationMs: number;
}

export interface ReviewOrchestratorOptions {
  planner: PlannerAgent;
  specialists?: Partial<Record<SpecialistAgentName, Agent>>;
}

export class ReviewOrchestrator {
  private readonly planner: PlannerAgent;
  private readonly specialists: Partial<Record<SpecialistAgentName, Agent>>;

  constructor(options: ReviewOrchestratorOptions) {
    this.planner = options.planner;
    this.specialists = options.specialists ?? {};
  }

  public async runReview(
    context: AgentContext,
    callbacks?: {
      onPlanCreated?: (plan: ReviewPlan) => Promise<void> | void;
    },
  ): Promise<OrchestrationResult> {
    const startedAt = Date.now();
    const log = withTraceId(context.logger, context.traceId);
    const budgetTracker = new TokenBudgetTracker(context.tokenBudget ?? 120_000);

    const execContext: AgentExecutionContext = {
      ...context,
      budgetTracker,
    };

    const plan = await this.planner.createPlan(execContext, callbacks?.onPlanCreated);

    if (plan.tasks.length === 0) {
      return {
        status: 'completed',
        plan,
        findings: [],
        failedAgents: [],
        skippedAgents: [],
        tokenUsage: budgetTracker.snapshot(),
        durationMs: Date.now() - startedAt,
      };
    }

    const enabledSet = new Set(context.settings.enabledAgents);
    const scheduled: Array<{ agentName: SpecialistAgentName; agent: Agent; files: string[] }> = [];
    const skippedAgents: SpecialistAgentName[] = [];

    for (const task of plan.tasks) {
      if (!enabledSet.has(task.agent)) {
        skippedAgents.push(task.agent);
        continue;
      }
      const specialist = this.specialists[task.agent];
      if (!specialist) {
        skippedAgents.push(task.agent);
        await context.onStep?.({
          runId: context.runId,
          traceId: context.traceId,
          agent: task.agent,
          stepNumber: 1,
          actionType: 'plan',
          status: 'skipped',
          inputSummary: `Assigned ${task.files.length} files`,
          outputSummary: `Specialist "${task.agent}" not registered in current runtime phase`,
          tokensUsed: 0,
        });
        continue;
      }
      scheduled.push({ agentName: task.agent, agent: specialist, files: task.files });
    }

    if (scheduled.length === 0) {
      return {
        status: 'completed',
        plan,
        findings: [],
        failedAgents: [],
        skippedAgents,
        tokenUsage: budgetTracker.snapshot(),
        durationMs: Date.now() - startedAt,
      };
    }

    log.info(
      { specialists: scheduled.map((s) => s.agentName), skippedAgents },
      'Running planned specialist agents in parallel',
    );

    const settled = await Promise.allSettled(
      scheduled.map(async ({ agent, files }) => {
        const scopedContext: AgentExecutionContext = {
          ...execContext,
          targetFiles: files,
        };
        return agent.run(scopedContext);
      }),
    );

    const findings: Finding[] = [];
    const failedAgents: FailedSpecialistResult[] = [];

    settled.forEach((outcome, index) => {
      const target = scheduled[index];
      if (!target) return;

      if (outcome.status === 'fulfilled') {
        const tagged = outcome.value.map((finding) => ({
          ...finding,
          agent: finding.agent ?? target.agentName,
        }));
        findings.push(...tagged);
      } else {
        const message =
          outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
        failedAgents.push({ agent: target.agentName, error: message });
        log.warn(
          { agent: target.agentName, err: message },
          'Specialist agent failed; continuing with partial results',
        );
      }
    });

    const status: OrchestrationResult['status'] =
      failedAgents.length === 0
        ? 'completed'
        : failedAgents.length === scheduled.length
          ? 'failed'
          : 'partial';

    return {
      status,
      plan,
      findings,
      failedAgents,
      skippedAgents,
      tokenUsage: budgetTracker.snapshot(),
      durationMs: Date.now() - startedAt,
    };
  }
}
