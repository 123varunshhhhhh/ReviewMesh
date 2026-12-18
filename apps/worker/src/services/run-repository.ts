import type { PostReviewResult } from '@reviewmesh/agents';
import {
  type AgentStepEvent,
  AgentStepModel,
  type Finding,
  FindingModel,
  RepositoryModel,
  type RepositorySettings,
  type ReviewDiffSummary,
  type ReviewPlan,
  ReviewRunModel,
  type ReviewRunStatus,
  type SeverityCounts,
} from '@reviewmesh/shared';

export interface RecordReviewCompletedInput {
  runId: string;
  repositoryId?: string;
  traceId: string;
  status: ReviewRunStatus;
  diffSummary: ReviewDiffSummary;
  durationMs: number;
  summary: string;
  plan?: ReviewPlan;
  totalTokens?: number;
  findings?: Finding[];
  severityCounts?: SeverityCounts;
}

export interface WorkerRunStore {
  markReviewing(runId: string): Promise<void>;
  getRepositorySettings(repositoryId: string): Promise<RepositorySettings>;
  recordAgentStep(event: AgentStepEvent): Promise<void>;
  savePlan(runId: string, plan: ReviewPlan): Promise<void>;
  recordReviewCompleted(input: RecordReviewCompletedInput): Promise<void>;
  claimGitHubPublication(runId: string): Promise<boolean>;
  saveGitHubPublication(runId: string, result: PostReviewResult): Promise<void>;
  markGitHubPublicationFailed(runId: string): Promise<void>;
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
    if (input.findings && input.findings.length > 0 && input.repositoryId) {
      await FindingModel.deleteMany({ runId: input.runId });
      await FindingModel.insertMany(
        input.findings.map((finding) => ({
          runId: input.runId,
          repositoryId: input.repositoryId,
          traceId: input.traceId,
          agent: finding.agent ?? 'reviewer',
          file: finding.file,
          line: finding.line,
          ...(finding.endLine !== undefined ? { endLine: finding.endLine } : {}),
          ...(finding.diffPosition !== undefined ? { diffPosition: finding.diffPosition } : {}),
          severity: finding.severity,
          category: finding.category,
          message: finding.message,
          confidence: finding.confidence,
          evidence: finding.evidence,
          ...(finding.suggestedFix !== undefined ? { suggestedFix: finding.suggestedFix } : {}),
          ...(finding.ruleId !== undefined ? { ruleId: finding.ruleId } : {}),
          verified: finding.verified ?? false,
          ...(finding.exploitTestCode !== undefined
            ? { exploitTestCode: finding.exploitTestCode }
            : {}),
          ...(finding.exploitOutput !== undefined ? { exploitOutput: finding.exploitOutput } : {}),
          postedToGitHub: false,
          fixStatus: 'none',
        })),
      );
    }

    await ReviewRunModel.findByIdAndUpdate(input.runId, {
      $set: {
        status: input.status,
        diffSummary: input.diffSummary,
        summary: input.summary,
        durationMs: input.durationMs,
        ...(input.plan !== undefined ? { plan: input.plan } : {}),
        ...(input.totalTokens !== undefined ? { totalTokens: input.totalTokens } : {}),
        ...(input.severityCounts !== undefined ? { severityCounts: input.severityCounts } : {}),
      },
    });
  }

  public async claimGitHubPublication(runId: string): Promise<boolean> {
    const result = await ReviewRunModel.updateOne(
      { _id: runId, githubPublication: { $exists: false }, githubReviewId: { $exists: false } },
      { $set: { githubPublication: { status: 'publishing' } } },
    );
    return result.modifiedCount === 1;
  }

  public async saveGitHubPublication(runId: string, result: PostReviewResult): Promise<void> {
    const { reviewId, checkRunId, ...publication } = result;
    await ReviewRunModel.updateOne(
      { _id: runId, 'githubPublication.status': 'publishing' },
      {
        $set: {
          githubPublication: { ...publication, status: 'posted' },
          githubReviewId: reviewId,
          ...(checkRunId === undefined ? {} : { githubCheckRunId: checkRunId }),
        },
      },
    );
    if (result.comments.length) {
      await FindingModel.updateMany(
        {
          runId,
          $or: result.comments.map(({ path, position }) => ({
            file: path,
            diffPosition: position,
          })),
        },
        { $set: { postedToGitHub: true } },
      );
    }
  }

  public async markGitHubPublicationFailed(runId: string): Promise<void> {
    await ReviewRunModel.updateOne(
      { _id: runId, 'githubPublication.status': 'publishing' },
      { $set: { 'githubPublication.status': 'failed' } },
    );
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
