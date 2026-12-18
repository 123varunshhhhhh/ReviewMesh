import {
  type Agent,
  type AgentActionType,
  type AgentContext,
  type AgentName,
  type AgentStepEvent,
  type Finding,
  type TokenUsage,
  withTraceId,
} from '@reviewmesh/shared';
import {
  LLMProviderError,
  TokenBudgetExceededError,
  TokenBudgetTracker,
} from '../llm/llm-provider.js';
import { retryWithBackoff } from './retry.js';

export class AgentStepLimitError extends Error {
  public readonly agent: AgentName;
  public readonly maxSteps: number;

  constructor(agent: AgentName, maxSteps: number) {
    super(`Agent "${agent}" reached step limit (${maxSteps})`);
    this.name = 'AgentStepLimitError';
    this.agent = agent;
    this.maxSteps = maxSteps;
  }
}

export class AgentStepTimeoutError extends Error {
  public readonly agent: AgentName;
  public readonly stepNumber: number;
  public readonly timeoutMs: number;

  constructor(agent: AgentName, stepNumber: number, timeoutMs: number) {
    super(`Agent "${agent}" step ${stepNumber} timed out after ${timeoutMs}ms`);
    this.name = 'AgentStepTimeoutError';
    this.agent = agent;
    this.stepNumber = stepNumber;
    this.timeoutMs = timeoutMs;
  }
}

export interface StepMetadata {
  actionType: AgentActionType;
  toolName?: string;
  inputSummary?: string;
  retryable?: boolean;
  maxRetries?: number;
  requiresTokenBudget?: boolean;
}

export interface StepResult<T> {
  output: T;
  outputSummary?: string;
  tokensUsed?: number;
  tokenUsage?: TokenUsage;
}

export interface AgentExecutionHelpers {
  readonly budget: TokenBudgetTracker;
  skipStep(reason: string): Promise<void>;
  runStep<T>(meta: StepMetadata, fn: () => Promise<StepResult<T>>): Promise<T>;
}

export interface BaseAgentConfig {
  defaultMaxSteps?: number;
  defaultStepTimeoutMs?: number;
  defaultTokenBudget?: number;
  defaultRetryBaseDelayMs?: number;
}

export interface AgentExecutionContext extends AgentContext {
  budgetTracker?: TokenBudgetTracker;
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => Error,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(onTimeout());
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export abstract class BaseAgent implements Agent {
  public abstract readonly name: AgentName;
  private readonly defaultMaxSteps: number;
  private readonly defaultStepTimeoutMs: number;
  private readonly defaultTokenBudget: number;
  private readonly defaultRetryBaseDelayMs: number;

  constructor(config?: BaseAgentConfig) {
    this.defaultMaxSteps = config?.defaultMaxSteps ?? 6;
    this.defaultStepTimeoutMs = config?.defaultStepTimeoutMs ?? 30_000;
    this.defaultTokenBudget = config?.defaultTokenBudget ?? 120_000;
    this.defaultRetryBaseDelayMs = config?.defaultRetryBaseDelayMs ?? 250;
  }

  public async run(context: AgentExecutionContext): Promise<Finding[]> {
    const maxSteps = context.maxSteps ?? this.defaultMaxSteps;
    const stepTimeoutMs = context.stepTimeoutMs ?? this.defaultStepTimeoutMs;
    const budget =
      context.budgetTracker ??
      new TokenBudgetTracker(context.tokenBudget ?? this.defaultTokenBudget);
    const log = withTraceId(context.logger, context.traceId);

    let stepCounter = 0;

    const emitStep = async (event: AgentStepEvent): Promise<void> => {
      await context.onStep?.(event);
    };

    const helpers: AgentExecutionHelpers = {
      budget,
      skipStep: async (reason: string): Promise<void> => {
        stepCounter += 1;
        if (stepCounter > maxSteps) throw new AgentStepLimitError(this.name, maxSteps);
        await emitStep({
          runId: context.runId,
          traceId: context.traceId,
          agent: this.name,
          stepNumber: stepCounter,
          actionType: 'plan',
          status: 'skipped',
          outputSummary: reason,
          tokensUsed: 0,
        });
      },
      runStep: async <T>(meta: StepMetadata, fn: () => Promise<StepResult<T>>): Promise<T> => {
        stepCounter += 1;
        if (stepCounter > maxSteps) {
          throw new AgentStepLimitError(this.name, maxSteps);
        }
        const currentStep = stepCounter;

        if (meta.requiresTokenBudget) {
          budget.assertAvailable();
        }

        const startedAt = Date.now();
        await emitStep({
          runId: context.runId,
          traceId: context.traceId,
          agent: this.name,
          stepNumber: currentStep,
          actionType: meta.actionType,
          ...(meta.toolName !== undefined ? { toolName: meta.toolName } : {}),
          status: 'running',
          ...(meta.inputSummary !== undefined ? { inputSummary: meta.inputSummary } : {}),
          tokensUsed: 0,
        });

        try {
          const stepResult = await retryWithBackoff(
            () =>
              withTimeout(
                fn(),
                stepTimeoutMs,
                () => new AgentStepTimeoutError(this.name, currentStep, stepTimeoutMs),
              ),
            {
              maxRetries: meta.retryable ? (meta.maxRetries ?? 2) : 0,
              baseDelayMs: this.defaultRetryBaseDelayMs,
              shouldRetry: (err) => {
                if (err instanceof TokenBudgetExceededError) return false;
                if (err instanceof AgentStepLimitError) return false;
                if (err instanceof AgentStepTimeoutError) return false;
                if (err instanceof LLMProviderError) return err.retryable;
                return Boolean(meta.retryable);
              },
              onRetry: (err, attempt, delayMs) => {
                log.warn(
                  {
                    agent: this.name,
                    stepNumber: currentStep,
                    attempt,
                    delayMs,
                    err: err instanceof Error ? err.message : String(err),
                  },
                  'Retrying agent step after transient failure',
                );
              },
            },
          );

          const durationMs = Date.now() - startedAt;
          if (stepResult.tokenUsage) {
            budget.consume(stepResult.tokenUsage);
          } else if (stepResult.tokensUsed && stepResult.tokensUsed > 0) {
            budget.consume({
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: stepResult.tokensUsed,
            });
          }

          const tokensUsed = stepResult.tokenUsage?.totalTokens ?? stepResult.tokensUsed ?? 0;

          await emitStep({
            runId: context.runId,
            traceId: context.traceId,
            agent: this.name,
            stepNumber: currentStep,
            actionType: meta.actionType,
            ...(meta.toolName !== undefined ? { toolName: meta.toolName } : {}),
            status: 'completed',
            ...(meta.inputSummary !== undefined ? { inputSummary: meta.inputSummary } : {}),
            ...(stepResult.outputSummary !== undefined
              ? { outputSummary: stepResult.outputSummary }
              : {}),
            tokensUsed,
            durationMs,
          });

          return stepResult.output;
        } catch (err) {
          const durationMs = Date.now() - startedAt;
          const errorMessage = err instanceof Error ? err.message : String(err);
          await emitStep({
            runId: context.runId,
            traceId: context.traceId,
            agent: this.name,
            stepNumber: currentStep,
            actionType: meta.actionType,
            ...(meta.toolName !== undefined ? { toolName: meta.toolName } : {}),
            status: 'failed',
            ...(meta.inputSummary !== undefined ? { inputSummary: meta.inputSummary } : {}),
            tokensUsed: 0,
            durationMs,
            error: errorMessage,
          });
          throw err;
        }
      },
    };

    log.info({ agent: this.name, maxSteps, stepTimeoutMs }, 'Starting agent execution');
    const findings = await this.execute(helpers, context);
    log.info(
      {
        agent: this.name,
        findingCount: findings.length,
        stepsExecuted: stepCounter,
        tokenUsage: budget.snapshot(),
      },
      'Completed agent execution',
    );
    return findings;
  }

  protected abstract execute(
    helpers: AgentExecutionHelpers,
    context: AgentExecutionContext,
  ): Promise<Finding[]>;
}
