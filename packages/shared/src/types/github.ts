import { z } from 'zod';

export const PullRequestWebhookActionSchema = z.enum([
  'opened',
  'synchronize',
  'reopened',
  'closed',
  'edited',
  'labeled',
  'unlabeled',
  'ready_for_review',
  'converted_to_draft',
]);

export const REVIEWABLE_PR_ACTIONS = new Set<string>(['opened', 'synchronize', 'reopened']);

export const PullRequestWebhookPayloadSchema = z.object({
  action: z.string().min(1),
  number: z.number().int().positive(),
  installation: z
    .object({
      id: z.number().int().positive(),
    })
    .optional(),
  repository: z.object({
    id: z.number().int().positive(),
    name: z.string().min(1),
    full_name: z.string().min(1),
    default_branch: z.string().min(1).default('main'),
    owner: z.object({
      login: z.string().min(1),
    }),
  }),
  pull_request: z.object({
    id: z.number().int().positive(),
    number: z.number().int().positive(),
    title: z.string(),
    state: z.enum(['open', 'closed']),
    merged: z.boolean().optional(),
    html_url: z.string().url(),
    draft: z.boolean().optional(),
    user: z.object({
      login: z.string().min(1),
    }),
    head: z.object({
      ref: z.string().min(1),
      sha: z.string().min(7),
    }),
    base: z.object({
      ref: z.string().min(1),
      sha: z.string().min(7),
    }),
  }),
});

export type PullRequestWebhookPayload = z.infer<typeof PullRequestWebhookPayloadSchema>;
