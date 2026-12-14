import {
  type Agent,
  type AgentContext,
  type Finding,
  type ReviewPlan,
  type SpecialistAgentName,
  type TokenUsage,
  withTraceId,
} from '@reviewmesh/shared';
import type { PlannerAgent } from '../agents/planner-agent.js';
import type { AgentExecutionContext } from '../core/base-agent.js';
import { TokenBudgetTracker } from '../llm/llm-provider.js';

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
  reviewer?: Agent;
  fixer?: Agent;
}

function mergeTestAgentFindings(
  stageOneFindings: Finding[],
  testAgentFindings: Finding[],
): Finding[] {
  const merged = stageOneFindings.map((f) => ({ ...f }));

  for (const tf of testAgentFindings) {
    if (tf.category === 'security' && tf.verified) {
      const matchIndex = merged.findIndex(
        (existing) =>
          existing.category === 'security' &&
          existing.file === tf.file &&
          Math.abs(existing.line - tf.line) <= 2,
      );
      if (matchIndex !== -1) {
        const current = merged[matchIndex];
        if (current) {
          merged[matchIndex] = {
            ...current,
            confidence: Math.max(current.confidence, tf.confidence),
            verified: true,
            ...(tf.exploitTestCode !== undefined ? { exploitTestCode: tf.exploitTestCode } : {}),
            ...(tf.exploitOutput !== undefined ? { exploitOutput: tf.exploitOutput } : {}),
          };
          continue;
        }
      }
    }
    merged.push(tf);
  }

  return merged;
}

export class ReviewOrchestrator {
  private readonly planner: PlannerAgent;
  private readonly specialists: Partial<Record<SpecialistAgentName, Agent>>;
  private readonly reviewer: Agent | undefined;
  private readonly fixer: Agent | undefined;

  constructor(options: ReviewOrchestratorOptions) {
    this.planner = options.planner;
    this.specialists = options.specialists ?? {};
    this.reviewer = options.reviewer ?? undefined;
    this.fixer = options.fixer ?? undefined;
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
    const stageOneScheduled: Array<{
      agentName: SpecialistAgentName;
      agent: Agent;
      files: string[];
    }> = [];
    let testTask: { agent: Agent; files: string[] } | undefined;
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
      if (task.agent === 'test') {
        testTask = { agent: specialist, files: task.files };
      } else {
        stageOneScheduled.push({ agentName: task.agent, agent: specialist, files: task.files });
      }
    }

    const totalScheduledCount = stageOneScheduled.length + (testTask ? 1 : 0);
    if (totalScheduledCount === 0) {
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

    let findings: Finding[] = [];
    const failedAgents: FailedSpecialistResult[] = [];

    // Stage 1: Execute Security, Performance, Style specialists in parallel
    if (stageOneScheduled.length > 0) {
      log.info(
        { specialists: stageOneScheduled.map((s) => s.agentName), skippedAgents },
        'Running Stage 1 specialist agents in parallel',
      );

      const settled = await Promise.allSettled(
        stageOneScheduled.map(async ({ agent, files }) => {
          const scopedContext: AgentExecutionContext = {
            ...execContext,
            targetFiles: files,
          };
          return agent.run(scopedContext);
        }),
      );

      settled.forEach((outcome, index) => {
        const target = stageOneScheduled[index];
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
    }

    // Stage 2: Execute TestAgent with Stage 1 security findings as priorFindings for exploit verification
    if (testTask) {
      log.info({ priorFindingCount: findings.length }, 'Running Stage 2 TestAgent verification');
      const [testOutcome] = await Promise.allSettled([
        testTask.agent.run({
          ...execContext,
          targetFiles: testTask.files,
          priorFindings: findings,
        }),
      ]);

      if (testOutcome.status === 'fulfilled') {
        findings = mergeTestAgentFindings(findings, testOutcome.value);
      } else {
        const message =
          testOutcome.reason instanceof Error
            ? testOutcome.reason.message
            : String(testOutcome.reason);
        failedAgents.push({ agent: 'test', error: message });
        log.warn({ agent: 'test', err: message }, 'TestAgent failed; keeping Stage 1 findings');
      }
    }

    const status: OrchestrationResult['status'] =
      failedAgents.length === 0
        ? 'completed'
        : failedAgents.length === totalScheduledCount
          ? 'failed'
          : 'partial';

    // Stage 3: Reviewer (dedupe, filter, rank, map to diff positions)
    let reviewedFindings = findings;
    if (this.reviewer) {
      log.info({ findingsIn: findings.length }, 'Running Stage 3: Reviewer');
      try {
        reviewedFindings = await this.reviewer.run({
          ...execContext,
          priorFindings: findings,
        });
        log.info(
          { findingsIn: findings.length, findingsOut: reviewedFindings.length },
          'Stage 3: Reviewer completed',
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        log.error({ err, agent: 'reviewer' }, 'Reviewer failed; using unfiltered findings');
        failedAgents.push({ agent: 'reviewer' as SpecialistAgentName, error: message });
      }
    }

    // Stage 4: Fixer (automated patch generation + sandbox verification for critical verified findings)
    let fixedFindings = reviewedFindings;
    if (this.fixer && context.settings.autoFixEnabled) {
      const fixableCandidates = reviewedFindings.filter(
        (f) => f.severity === 'critical' && f.verified === true,
      );
      if (fixableCandidates.length > 0) {
        log.info(
          { fixableCandidates: fixableCandidates.length },
          'Running Stage 4: Fixer for critical verified findings',
        );
        try {
          const fixerOutput = await this.fixer.run({
            ...execContext,
            priorFindings: reviewedFindings,
          });
          // Merge fixer output (findings with suggestedFix) back into reviewedFindings
          const fixMap = new Map(fixerOutput.map((f) => [`${f.file}:${f.line}`, f]));
          fixedFindings = reviewedFindings.map((f) => {
            const fixKey = `${f.file}:${f.line}`;
            const fixed = fixMap.get(fixKey);
            return fixed ?? f;
          });
          log.info({ fixesGenerated: fixerOutput.length }, 'Stage 4: Fixer completed');
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          log.error({ err, agent: 'fixer' }, 'Fixer failed; continuing with unpatched findings');
          failedAgents.push({ agent: 'fixer' as SpecialistAgentName, error: message });
        }
      } else {
        log.info('Stage 4: Fixer skipped (no critical + verified findings)');
      }
    }

    return {
      status,
      plan,
      findings: fixedFindings,
      failedAgents,
      skippedAgents,
      tokenUsage: budgetTracker.snapshot(),
      durationMs: Date.now() - startedAt,
    };
  }
}
