import mongoose, { type Model, Schema } from 'mongoose';
import type { AgentName, Severity } from '../../types/finding.js';

export interface RepositorySettings {
  enabledAgents: AgentName[];
  severityThreshold: Severity;
  autoFixEnabled: boolean;
  maxFixAttempts: number;
}

export interface RepositoryAttrs {
  githubRepoId: number;
  owner: string;
  name: string;
  fullName: string;
  installationId: number;
  defaultBranch: string;
  settings: RepositorySettings;
  lastIndexedSha?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const repositorySettingsSchema = new Schema<RepositorySettings>(
  {
    enabledAgents: {
      type: [String],
      default: ['security', 'performance', 'test', 'style'],
    },
    severityThreshold: {
      type: String,
      enum: ['critical', 'high', 'medium', 'low', 'info'],
      default: 'low',
    },
    autoFixEnabled: {
      type: Boolean,
      default: true,
    },
    maxFixAttempts: {
      type: Number,
      default: 3,
      min: 1,
      max: 5,
    },
  },
  { _id: false },
);

const repositorySchema = new Schema<RepositoryAttrs>(
  {
    githubRepoId: { type: Number, required: true, unique: true },
    owner: { type: String, required: true },
    name: { type: String, required: true },
    fullName: { type: String, required: true, index: true },
    installationId: { type: Number, required: true, index: true },
    defaultBranch: { type: String, required: true, default: 'main' },
    settings: { type: repositorySettingsSchema, default: () => ({}) },
    lastIndexedSha: { type: String, required: false },
  },
  { timestamps: true },
);

export const RepositoryModel: Model<RepositoryAttrs> =
  (mongoose.models['Repository'] as Model<RepositoryAttrs> | undefined) ??
  mongoose.model<RepositoryAttrs>('Repository', repositorySchema);
