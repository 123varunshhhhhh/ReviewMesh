import { z } from 'zod';
import type { AgentActionType, AgentStepStatus } from '../db/models/agent-step.model.js';
import type { RepositorySettings } from '../db/models/repository.model.js';
import type { Logger } from '../logger/logger.js';
import type { DiffFile } from './diff.js';
import type { AgentName, Finding } from './finding.js';

export const SpecialistAgentNameSchema = z.enum(['security', 'performance', 'test', 'style']);
export type SpecialistAgentName = z.infer<typeof SpecialistAgentNameSchema>;

export const ReviewPlanTaskSchema = z.object({
  agent: SpecialistAgentNameSchema,
  files: z.array(z.string().min(1)),
  priority: z.enum(['high', 'medium', 'low']).default('medium'),
  rationale: z.string().min(1),
});

export type ReviewPlanTask = z.infer<typeof ReviewPlanTaskSchema>;

export const ReviewPlanSchema = z.object({
  summary: z.string().min(1),
  riskLevel: z.enum(['high', 'medium', 'low']),
  skipReason: z.string().optional(),
  tasks: z.array(ReviewPlanTaskSchema),
});

export type ReviewPlan = z.infer<typeof ReviewPlanSchema>;

export interface AgentStepEvent {
  runId: string;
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
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AgentContext {
  traceId: string;
  runId: string;
  repoFullName: string;
  workspacePath: string;
  prNumber: number;
  prTitle?: string;
  prAuthor?: string;
  headSha: string;
  baseSha: string;
  diffFiles: DiffFile[];
  priorFindings?: Finding[];
  targetFiles?: string[];
  settings: RepositorySettings;
  logger: Logger;
  maxSteps?: number;
  stepTimeoutMs?: number;
  tokenBudget?: number;
  onStep?: (event: AgentStepEvent) => Promise<void> | void;
}

export interface Agent {
  readonly name: AgentName;
  run(context: AgentContext): Promise<Finding[]>;
}
