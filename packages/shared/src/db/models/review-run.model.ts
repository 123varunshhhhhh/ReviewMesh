import mongoose, { type Model, Schema, type Types } from 'mongoose';
import { emptySeverityCounts, type SeverityCounts } from '../../types/finding.js';

export type ReviewRunStatus = 'queued' | 'reviewing' | 'completed' | 'failed' | 'partial';

export interface DiffFileSummary {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  hunkCount: number;
  validRightLineCount: number;
}

export interface ReviewDiffSummary {
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  totalHunks: number;
  files: DiffFileSummary[];
}

export interface GitHubReviewComment {
  path: string;
  line: number;
  position: number;
  body: string;
}

export interface GitHubPublication {
  status: 'publishing' | 'posted' | 'failed';
  reviewUrl?: string;
  event?: 'COMMENT' | 'REQUEST_CHANGES';
  body?: string;
  comments?: GitHubReviewComment[];
  postedAt?: Date;
}

export interface ReviewRunAttrs {
  traceId: string;
  repositoryId: Types.ObjectId;
  pullRequestId: Types.ObjectId;
  prNumber: number;
  headSha: string;
  deliveryId: string;
  status: ReviewRunStatus;
  plan?: Record<string, unknown>;
  summary?: string;
  diffSummary?: ReviewDiffSummary;
  severityCounts: SeverityCounts;
  totalTokens: number;
  estimatedCostUsd: number;
  durationMs?: number;
  githubPublication?: GitHubPublication;
  githubReviewId?: number;
  githubCheckRunId?: number;
  fixPrNumber?: number;
  fixPrUrl?: string;
  error?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const severityCountsSchema = new Schema<SeverityCounts>(
  {
    critical: { type: Number, default: 0 },
    high: { type: Number, default: 0 },
    medium: { type: Number, default: 0 },
    low: { type: Number, default: 0 },
    info: { type: Number, default: 0 },
  },
  { _id: false },
);

const diffFileSummarySchema = new Schema<DiffFileSummary>(
  {
    filename: { type: String, required: true },
    status: { type: String, required: true },
    additions: { type: Number, required: true },
    deletions: { type: Number, required: true },
    hunkCount: { type: Number, required: true },
    validRightLineCount: { type: Number, required: true },
  },
  { _id: false },
);

const diffSummarySchema = new Schema<ReviewDiffSummary>(
  {
    totalFiles: { type: Number, required: true },
    totalAdditions: { type: Number, required: true },
    totalDeletions: { type: Number, required: true },
    totalHunks: { type: Number, required: true },
    files: { type: [diffFileSummarySchema], default: [] },
  },
  { _id: false },
);

const githubReviewCommentSchema = new Schema<GitHubReviewComment>(
  {
    path: { type: String, required: true },
    line: { type: Number, required: true },
    position: { type: Number, required: true },
    body: { type: String, required: true },
  },
  { _id: false },
);

const githubPublicationSchema = new Schema<GitHubPublication>(
  {
    status: { type: String, enum: ['publishing', 'posted', 'failed'], required: true },
    reviewUrl: String,
    event: { type: String, enum: ['COMMENT', 'REQUEST_CHANGES'] },
    body: String,
    comments: { type: [githubReviewCommentSchema], default: undefined },
    postedAt: Date,
  },
  { _id: false },
);

const reviewRunSchema = new Schema<ReviewRunAttrs>(
  {
    traceId: { type: String, required: true, unique: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
    pullRequestId: { type: Schema.Types.ObjectId, ref: 'PullRequest', required: true },
    prNumber: { type: Number, required: true },
    headSha: { type: String, required: true },
    deliveryId: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ['queued', 'reviewing', 'completed', 'failed', 'partial'],
      default: 'queued',
      index: true,
    },
    plan: { type: Schema.Types.Mixed, required: false },
    summary: { type: String, required: false },
    diffSummary: { type: diffSummarySchema, required: false },
    severityCounts: { type: severityCountsSchema, default: emptySeverityCounts },
    totalTokens: { type: Number, default: 0 },
    estimatedCostUsd: { type: Number, default: 0 },
    durationMs: { type: Number, required: false },
    githubPublication: { type: githubPublicationSchema, default: undefined },
    githubReviewId: { type: Number, required: false },
    githubCheckRunId: { type: Number, required: false },
    fixPrNumber: { type: Number, required: false },
    fixPrUrl: { type: String, required: false },
    error: { type: String, required: false },
  },
  { timestamps: true },
);

// Guarantees the same PR commit is never reviewed twice.
reviewRunSchema.index({ repositoryId: 1, prNumber: 1, headSha: 1 }, { unique: true });

export const ReviewRunModel: Model<ReviewRunAttrs> =
  (mongoose.models['ReviewRun'] as Model<ReviewRunAttrs> | undefined) ??
  mongoose.model<ReviewRunAttrs>('ReviewRun', reviewRunSchema);
