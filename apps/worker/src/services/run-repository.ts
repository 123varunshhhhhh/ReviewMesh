import { AgentStepModel, type ReviewDiffSummary, ReviewRunModel } from '@reviewmesh/shared';

export interface RecordDiffParsedInput {
  runId: string;
  traceId: string;
  diffSummary: ReviewDiffSummary;
  durationMs: number;
  summary: string;
}

export interface WorkerRunStore {
  markReviewing(runId: string): Promise<void>;
  recordDiffParsed(input: RecordDiffParsedInput): Promise<void>;
  markFailed(runId: string, traceId: string, errorMessage: string): Promise<void>;
}

export class MongoWorkerRunStore implements WorkerRunStore {
  public async markReviewing(runId: string): Promise<void> {
    await ReviewRunModel.findByIdAndUpdate(runId, {
      $set: { status: 'reviewing' },
    });
  }

  public async recordDiffParsed(input: RecordDiffParsedInput): Promise<void> {
    await AgentStepModel.create({
      runId: input.runId,
      traceId: input.traceId,
      agent: 'planner',
      stepNumber: 1,
      actionType: 'tool_call',
      toolName: 'fetchAndParseDiff',
      status: 'completed',
      inputSummary: `Fetched PR diff (${input.diffSummary.totalFiles} files)`,
      outputSummary: input.summary,
      tokensUsed: 0,
      durationMs: input.durationMs,
    });

    await ReviewRunModel.findByIdAndUpdate(input.runId, {
      $set: {
        status: 'completed',
        diffSummary: input.diffSummary,
        summary: input.summary,
        durationMs: input.durationMs,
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
      toolName: 'fetchAndParseDiff',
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
