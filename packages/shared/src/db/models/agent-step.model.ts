import mongoose, { type Model, Schema, type Types } from 'mongoose';
import type { AgentName } from '../../types/finding.js';

export type AgentActionType = 'plan' | 'tool_call' | 'llm_call' | 'verify' | 'fix' | 'aggregate';
export type AgentStepStatus = 'running' | 'completed' | 'failed' | 'skipped';

export interface AgentStepAttrs {
  runId: Types.ObjectId;
  traceId: string;
  agent: AgentName;
  stepNumber: number;
  actionType: AgentActionType;
  toolName?: string;
  status: AgentStepStatus;
  inputSummary?: string;
  outputSummary?: string;
  tokensUsed: number;
  durationMs?: number;
  error?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const agentStepSchema = new Schema<AgentStepAttrs>(
  {
    runId: { type: Schema.Types.ObjectId, ref: 'ReviewRun', required: true },
    traceId: { type: String, required: true, index: true },
    agent: {
      type: String,
      enum: ['planner', 'security', 'performance', 'test', 'style', 'reviewer', 'fixer'],
      required: true,
    },
    stepNumber: { type: Number, required: true, min: 1 },
    actionType: {
      type: String,
      enum: ['plan', 'tool_call', 'llm_call', 'verify', 'fix', 'aggregate'],
      required: true,
    },
    toolName: { type: String, required: false },
    status: {
      type: String,
      enum: ['running', 'completed', 'failed', 'skipped'],
      required: true,
    },
    inputSummary: { type: String, required: false },
    outputSummary: { type: String, required: false },
    tokensUsed: { type: Number, default: 0 },
    durationMs: { type: Number, required: false },
    error: { type: String, required: false },
  },
  { timestamps: true },
);

agentStepSchema.index({ runId: 1, createdAt: 1 });

export const AgentStepModel: Model<AgentStepAttrs> =
  (mongoose.models['AgentStep'] as Model<AgentStepAttrs> | undefined) ??
  mongoose.model<AgentStepAttrs>('AgentStep', agentStepSchema);
