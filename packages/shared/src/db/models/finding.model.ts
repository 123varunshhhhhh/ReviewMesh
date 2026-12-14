import mongoose, { type Model, Schema, type Types } from 'mongoose';
import type { AgentName, FindingCategory, Severity } from '../../types/finding.js';

export type FixStatus = 'none' | 'fixed' | 'failed';

export interface FindingAttrs {
  runId: Types.ObjectId;
  repositoryId: Types.ObjectId;
  traceId: string;
  agent: AgentName;
  file: string;
  line: number;
  endLine?: number;
  diffPosition?: number;
  severity: Severity;
  category: FindingCategory;
  message: string;
  confidence: number;
  evidence: string;
  suggestedFix?: string;
  ruleId?: string;
  verified: boolean;
  exploitTestCode?: string;
  exploitOutput?: string;
  postedToGitHub: boolean;
  fixStatus: FixStatus;
  createdAt?: Date;
  updatedAt?: Date;
}

const findingSchema = new Schema<FindingAttrs>(
  {
    runId: { type: Schema.Types.ObjectId, ref: 'ReviewRun', required: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
    traceId: { type: String, required: true, index: true },
    agent: {
      type: String,
      enum: ['planner', 'security', 'performance', 'test', 'style', 'reviewer', 'fixer'],
      required: true,
    },
    file: { type: String, required: true },
    line: { type: Number, required: true, min: 1 },
    endLine: { type: Number, required: false, min: 1 },
    diffPosition: { type: Number, required: false, min: 1 },
    severity: {
      type: String,
      enum: ['critical', 'high', 'medium', 'low', 'info'],
      required: true,
    },
    category: {
      type: String,
      enum: ['security', 'performance', 'correctness', 'style', 'testing'],
      required: true,
    },
    message: { type: String, required: true },
    confidence: { type: Number, required: true, min: 0, max: 1 },
    evidence: { type: String, required: true },
    suggestedFix: { type: String, required: false },
    ruleId: { type: String, required: false },
    verified: { type: Boolean, default: false },
    exploitTestCode: { type: String, required: false },
    exploitOutput: { type: String, required: false },
    postedToGitHub: { type: Boolean, default: false },
    fixStatus: { type: String, enum: ['none', 'fixed', 'failed'], default: 'none' },
  },
  { timestamps: true },
);

findingSchema.index({ runId: 1, severity: 1 });
findingSchema.index({ repositoryId: 1, category: 1 });

export const FindingModel: Model<FindingAttrs> =
  (mongoose.models['Finding'] as Model<FindingAttrs> | undefined) ??
  mongoose.model<FindingAttrs>('Finding', findingSchema);
