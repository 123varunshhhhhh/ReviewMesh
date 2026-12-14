import {
  PullRequestModel,
  type PullRequestWebhookPayload,
  RepositoryModel,
  ReviewRunModel,
} from '@reviewmesh/shared';

export interface CreateReviewRunInput {
  traceId: string;
  repositoryId: string;
  pullRequestId: string;
  prNumber: number;
  headSha: string;
  deliveryId: string;
}

export type CreateReviewRunResult =
  { created: true; runId: string } | { created: false; existingRunId: string };

export interface WebhookPersistence {
  upsertRepositoryAndPr(
    payload: PullRequestWebhookPayload,
    installationId: number,
  ): Promise<{ repositoryId: string; pullRequestId: string }>;
  createReviewRunIfNewCommit(input: CreateReviewRunInput): Promise<CreateReviewRunResult>;
  markRunFailed(runId: string, errorMessage: string): Promise<void>;
}

function isMongoDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

export class MongoWebhookPersistence implements WebhookPersistence {
  public async upsertRepositoryAndPr(
    payload: PullRequestWebhookPayload,
    installationId: number,
  ): Promise<{ repositoryId: string; pullRequestId: string }> {
    const repoDoc = await RepositoryModel.findOneAndUpdate(
      { githubRepoId: payload.repository.id },
      {
        $set: {
          owner: payload.repository.owner.login,
          name: payload.repository.name,
          fullName: payload.repository.full_name,
          installationId,
          defaultBranch: payload.repository.default_branch,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    const prStatus = payload.pull_request.merged
      ? 'merged'
      : payload.pull_request.state === 'closed'
        ? 'closed'
        : 'open';

    const prDoc = await PullRequestModel.findOneAndUpdate(
      {
        repositoryId: repoDoc._id,
        prNumber: payload.pull_request.number,
      },
      {
        $set: {
          githubPrId: payload.pull_request.id,
          title: payload.pull_request.title,
          author: payload.pull_request.user.login,
          headBranch: payload.pull_request.head.ref,
          baseBranch: payload.pull_request.base.ref,
          headSha: payload.pull_request.head.sha,
          baseSha: payload.pull_request.base.sha,
          status: prStatus,
          htmlUrl: payload.pull_request.html_url,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    return {
      repositoryId: repoDoc._id.toString(),
      pullRequestId: prDoc._id.toString(),
    };
  }

  public async createReviewRunIfNewCommit(
    input: CreateReviewRunInput,
  ): Promise<CreateReviewRunResult> {
    try {
      const runDoc = await ReviewRunModel.create({
        traceId: input.traceId,
        repositoryId: input.repositoryId,
        pullRequestId: input.pullRequestId,
        prNumber: input.prNumber,
        headSha: input.headSha,
        deliveryId: input.deliveryId,
        status: 'queued',
      });
      return { created: true, runId: runDoc._id.toString() };
    } catch (err) {
      if (isMongoDuplicateKeyError(err)) {
        const existing = await ReviewRunModel.findOne({
          repositoryId: input.repositoryId,
          prNumber: input.prNumber,
          headSha: input.headSha,
        }).select('_id');

        if (existing) {
          return { created: false, existingRunId: existing._id.toString() };
        }
        return { created: false, existingRunId: 'duplicate' };
      }
      throw err;
    }
  }

  public async markRunFailed(runId: string, errorMessage: string): Promise<void> {
    await ReviewRunModel.findByIdAndUpdate(runId, {
      $set: {
        status: 'failed',
        error: errorMessage,
      },
    });
  }
}
