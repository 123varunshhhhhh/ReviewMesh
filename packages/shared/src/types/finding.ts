import { z } from 'zod';

export const SeveritySchema = z.enum(['critical', 'high', 'medium', 'low', 'info']);
export type Severity = z.infer<typeof SeveritySchema>;

export const FindingCategorySchema = z.enum([
  'security',
  'performance',
  'correctness',
  'style',
  'testing',
]);
export type FindingCategory = z.infer<typeof FindingCategorySchema>;

export const AgentNameSchema = z.enum([
  'planner',
  'security',
  'performance',
  'test',
  'style',
  'reviewer',
  'fixer',
]);
export type AgentName = z.infer<typeof AgentNameSchema>;

export const FindingSchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  endLine: z.number().int().positive().optional(),
  severity: SeveritySchema,
  category: FindingCategorySchema,
  message: z.string().min(1),
  confidence: z.number().min(0).max(1),
  evidence: z.string().min(1),
  suggestedFix: z.string().optional(),
  agent: AgentNameSchema.optional(),
  ruleId: z.string().optional(),
  verified: z.boolean().optional(),
  exploitTestCode: z.string().optional(),
  exploitOutput: z.string().optional(),
  diffPosition: z.number().int().positive().optional(),
});

export type Finding = z.infer<typeof FindingSchema>;

export interface SeverityCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
}

export function emptySeverityCounts(): SeverityCounts {
  return {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
}
