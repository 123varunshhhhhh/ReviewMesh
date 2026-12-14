import {
  type AgentStepEvent,
  AgentStepModel,
  RepositoryModel,
  type RepositorySettings,
  type ReviewDiffSummary,
  type ReviewPlan,
  ReviewRunModel,
  type ReviewRunStatus,
} from '@reviewmesh/shared';

export interface RecordReviewCompletedInput {
  runId: string;
  traceId: string;
  status: ReviewRunStatus;
  diffSummary: ReviewDiffSummary;
  durationMs: number;
  summary: string;
  plan?: ReviewPlan;
  totalTokens?: number;
}

export interface WorkerRunStore {
  markReviewing(runId: string): Promise<void>;
  getRepositorySettings(repositoryId: string): Promise<RepositorySettings>;
  recordAgentStep(event: AgentStepEvent): Promise<void>;
  savePlan(runId: string, plan: ReviewPlan): Promise<void>;
  recordReviewCompleted(input: RecordReviewCompletedInput): Promise<void>;
  markFailed(runId: string, traceId: string, errorMessage: string): Promise<void>;
}

const DEFAULT_SETTINGS: RepositorySettings = {
  enabledAgents: ['security', 'performance', 'test', 'style'],
  severityThreshold: 'low',
  autoFixEnabled: true,
  maxFixAttempts: 3,
};

export class MongoWorkerRunStore implements WorkerRunStore {
  public async markReviewing(runId: string): Promise<void> {
    await ReviewRunModel.findByIdAndUpdate(runId, {
      $set: { status: 'reviewing' },
    });
  }

  public async getRepositorySettings(repositoryId: string): Promise<RepositorySettings> {
    const repo = await RepositoryModel.findById(repositoryId).select('settings').lean();
    if (!repo) {
      return DEFAULT_SETTINGS;
    }
    return {
      enabledAgents: repo.settings.enabledAgents,
      severityThreshold: repo.settings.severityThreshold,
      autoFixEnabled: repo.settings.autoFixEnabled,
      maxFixAttempts: repo.settings.maxFixAttempts,
    };
  }

  public async recordAgentStep(event: AgentStepEvent): Promise<void> {
    await AgentStepModel.findOneAndUpdate(
      {
        runId: event.runId,
        agent: event.agent,
        stepNumber: event.stepNumber,
      },
      {
        $set: {
          traceId: event.traceId,
          actionType: event.actionType,
          status: event.status,
          tokensUsed: event.tokensUsed,
          ...(event.toolName !== undefined ? { toolName: event.toolName } : {}),
          ...(event.inputSummary !== undefined ? { inputSummary: event.inputSummary } : {}),
          ...(event.outputSummary !== undefined ? { outputSummary: event.outputSummary } : {}),
          ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
          ...(event.error !== undefined ? { error: event.error } : {}),
        },
      },
      { upsert: true, new: true },
    );
  }

  public async savePlan(runId: string, plan: ReviewPlan): Promise<void> {
    await ReviewRunModel.findByIdAndUpdate(runId, {
      $set: { plan },
    });
  }

  public async recordReviewCompleted(input: RecordReviewCompletedInput): Promise<void> {
    await ReviewRunModel.findByIdAndUpdate(input.runId, {
      $set: {
        status: input.status,
        diffSummary: input.diffSummary,
        summary: input.summary,
        durationMs: input.durationMs,
        ...(input.plan !== undefined ? { plan: input.plan } : {}),
        ...(input.totalTokens !== undefined ? { totalTokens: input.totalTokens } : {}),
      },
    });
  }

  public async markFailed(runId: string, traceId: string, errorMessage: string): Promise<void> {
    await AgentStepModel.create({
      runId,
      traceId,
      agent: 'planner',
      stepNumber: 1,
      actionType: 'tool_call',
      toolName: 'reviewPipeline',
      status: 'failed',
      error: errorMessage,
      tokensUsed: 0,
    }).catch(() => undefined);

    await ReviewRunModel.findByIdAndUpdate(runId, {
      $set: {
        status: 'failed',
        error: errorMessage,
      },
    });
  }
}
