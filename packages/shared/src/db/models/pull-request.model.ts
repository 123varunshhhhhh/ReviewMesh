import mongoose, { type Model, Schema, type Types } from 'mongoose';

export type PullRequestStatus = 'open' | 'closed' | 'merged';

export interface PullRequestAttrs {
  repositoryId: Types.ObjectId;
  githubPrId: number;
  prNumber: number;
  title: string;
  author: string;
  headBranch: string;
  baseBranch: string;
  headSha: string;
  baseSha: string;
  status: PullRequestStatus;
  htmlUrl: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const pullRequestSchema = new Schema<PullRequestAttrs>(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
    githubPrId: { type: Number, required: true },
    prNumber: { type: Number, required: true },
    title: { type: String, required: true },
    author: { type: String, required: true },
    headBranch: { type: String, required: true },
    baseBranch: { type: String, required: true },
    headSha: { type: String, required: true },
    baseSha: { type: String, required: true },
    status: { type: String, enum: ['open', 'closed', 'merged'], default: 'open' },
    htmlUrl: { type: String, required: true },
  },
  { timestamps: true },
);

pullRequestSchema.index({ repositoryId: 1, prNumber: 1 }, { unique: true });

export const PullRequestModel: Model<PullRequestAttrs> =
  (mongoose.models['PullRequest'] as Model<PullRequestAttrs> | undefined) ??
  mongoose.model<PullRequestAttrs>('PullRequest', pullRequestSchema);
