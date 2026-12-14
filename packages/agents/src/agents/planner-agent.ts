import {
  type AgentName,
  type Finding,
  type ReviewPlan,
  ReviewPlanSchema,
  type ReviewPlanTask,
  type SpecialistAgentName,
  SpecialistAgentNameSchema,
} from '@reviewmesh/shared';
import {
  type AgentExecutionContext,
  type AgentExecutionHelpers,
  BaseAgent,
  type BaseAgentConfig,
} from '../core/base-agent.js';
import { chunkPullRequestDiff, type DiffChunkingResult } from '../core/diff-chunker.js';
import type { LLMProvider } from '../llm/llm-provider.js';

export interface PlannerAgentOptions extends BaseAgentConfig {
  llm: LLMProvider;
  maxPromptChunks?: number;
}

const PLANNER_SYSTEM_PROMPT = `You are the Planner (Orchestrator) of ReviewMesh, a senior staff code review team.
Your job is to inspect the pull request file list and diff chunks, assess risk, and assign only relevant specialist agents to relevant files.

Available specialist agents:
- "security": SQL injection, hardcoded secrets, auth/authz gaps, unsafe eval/exec, path traversal, XSS.
- "performance": N+1 database/network calls in loops, O(n^2)+ nested loops, memory leaks, missing query limits/indexes.
- "test": Changed logic/handlers/utilities lacking unit tests, or security issues needing exploit proof verification.
- "style": Naming, dead code, repo-convention drift, formatting/lint issues in source files.

Return strict JSON matching:
{
  "summary": "Brief 1-2 sentence overview of PR risk and focus areas",
  "riskLevel": "high" | "medium" | "low",
  "skipReason": "Optional reason if no specialists need to run",
  "tasks": [
    {
      "agent": "security" | "performance" | "test" | "style",
      "files": ["exact/file/path.ts"],
      "priority": "high" | "medium" | "low",
      "rationale": "Why this agent should analyze these files"
    }
  ]
}

Rules:
- Only use exact file paths present in the PR diff.
- Only assign agents listed in enabledAgents.
- Do not assign code-analysis specialists to pure markdown/docs unless relevant.`;

function isCodeFile(filename: string): boolean {
  return !/\.(?:md|mdx|txt|rst|png|jpg|jpeg|gif|svg|ico|lock)$/i.test(filename);
}

export class PlannerAgent extends BaseAgent {
  public readonly name: AgentName = 'planner';
  private readonly llm: LLMProvider;
  private readonly maxPromptChunks: number;
  private readonly planCallbacks = new WeakMap<
    AgentExecutionContext,
    (plan: ReviewPlan) => Promise<void> | void
  >();

  constructor(options: PlannerAgentOptions) {
    super(options);
    this.llm = options.llm;
    this.maxPromptChunks = options.maxPromptChunks ?? 4;
  }

  public async createPlan(
    context: AgentExecutionContext,
    onPlan?: (plan: ReviewPlan) => Promise<void> | void,
  ): Promise<ReviewPlan> {
    let generatedPlan: ReviewPlan | undefined;
    const scopedContext: AgentExecutionContext = { ...context };
    this.planCallbacks.set(scopedContext, async (plan: ReviewPlan) => {
      generatedPlan = plan;
      await onPlan?.(plan);
    });

    try {
      await this.run(scopedContext);
    } finally {
      this.planCallbacks.delete(scopedContext);
    }

    if (!generatedPlan) {
      throw new Error('PlannerAgent finished without producing a ReviewPlan');
    }
    return generatedPlan;
  }

  protected async execute(
    helpers: AgentExecutionHelpers,
    context: AgentExecutionContext,
  ): Promise<Finding[]> {
    const chunking = await helpers.runStep<DiffChunkingResult>(
      {
        actionType: 'plan',
        toolName: 'diffChunker',
        inputSummary: `Chunking ${context.diffFiles.length} PR files`,
      },
      () => {
        const result = chunkPullRequestDiff(context.diffFiles);
        return Promise.resolve({
          output: result,
          outputSummary: `Created ${result.chunks.length} diff chunks (${result.skippedFiles.length} skipped)`,
        });
      },
    );

    const enabledSpecialists = context.settings.enabledAgents.filter(
      (agent): agent is SpecialistAgentName => SpecialistAgentNameSchema.safeParse(agent).success,
    );

    let plan: ReviewPlan;
    if (chunking.totalReviewableFiles === 0 || enabledSpecialists.length === 0) {
      plan = {
        summary:
          enabledSpecialists.length === 0
            ? 'No specialist agents are enabled for this repository.'
            : 'No reviewable code changes (only lockfiles, generated assets, or binary files).',
        riskLevel: 'low',
        skipReason: enabledSpecialists.length === 0 ? 'no_enabled_agents' : 'no_reviewable_files',
        tasks: [],
      };
    } else {
      const userPrompt = this.buildPrompt(context, chunking, enabledSpecialists);
      const rawPlan = await helpers.runStep<ReviewPlan>(
        {
          actionType: 'llm_call',
          toolName: this.llm.name,
          inputSummary: `Planning review across ${chunking.totalReviewableFiles} files for [${enabledSpecialists.join(', ')}]`,
          retryable: true,
          maxRetries: 2,
          requiresTokenBudget: true,
        },
        async () => {
          const response = await this.llm.generateJSON({
            systemPrompt: PLANNER_SYSTEM_PROMPT,
            userPrompt,
            schema: ReviewPlanSchema,
            modelTier: 'fast',
            temperature: 0.1,
          });
          return {
            output: response.data,
            outputSummary: `Planned ${response.data.tasks.length} specialist tasks (risk=${response.data.riskLevel})`,
            tokenUsage: response.usage,
          };
        },
      );

      plan = this.normalizePlan(rawPlan, context, enabledSpecialists);
    }

    const callback = this.planCallbacks.get(context);
    await callback?.(plan);

    return [];
  }

  private buildPrompt(
    context: AgentExecutionContext,
    chunking: DiffChunkingResult,
    enabledSpecialists: SpecialistAgentName[],
  ): string {
    const fileManifest = context.diffFiles
      .map((f) => `- ${f.filename} (${f.status}, +${f.additions}/-${f.deletions})`)
      .join('\n');

    const chunkPreviews = chunking.chunks
      .slice(0, this.maxPromptChunks)
      .map((chunk) => {
        const itemsText = chunk.items
          .map(
            (item) =>
              `### ${item.filename} (part ${item.partIndex}/${item.totalParts})\n${item.hunksText.slice(0, 2500)}`,
          )
          .join('\n\n');
        return `## Chunk ${chunk.chunkIndex}\n${itemsText}`;
      })
      .join('\n\n');

    const omittedNote =
      chunking.chunks.length > this.maxPromptChunks
        ? `\n(${chunking.chunks.length - this.maxPromptChunks} additional diff chunks omitted from preview; refer to file manifest above.)`
        : '';

    return [
      `Repository: ${context.repoFullName}`,
      `PR #${context.prNumber}${context.prTitle ? `: ${context.prTitle}` : ''}`,
      `enabledAgents: ${JSON.stringify(enabledSpecialists)}`,
      '',
      'Changed files manifest:',
      fileManifest,
      '',
      'Diff excerpts:',
      chunkPreviews,
      omittedNote,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private normalizePlan(
    rawPlan: ReviewPlan,
    context: AgentExecutionContext,
    enabledSpecialists: SpecialistAgentName[],
  ): ReviewPlan {
    const enabledSet = new Set(enabledSpecialists);
    const validFiles = new Set(context.diffFiles.map((f) => f.filename));
    const mergedByAgent = new Map<SpecialistAgentName, ReviewPlanTask>();

    for (const task of rawPlan.tasks) {
      if (!enabledSet.has(task.agent)) continue;
      const filteredFiles = Array.from(new Set(task.files.filter((file) => validFiles.has(file))));
      if (filteredFiles.length === 0) continue;

      const existing = mergedByAgent.get(task.agent);
      if (existing) {
        existing.files = Array.from(new Set([...existing.files, ...filteredFiles]));
      } else {
        mergedByAgent.set(task.agent, {
          agent: task.agent,
          files: filteredFiles,
          priority: task.priority,
          rationale: task.rationale,
        });
      }
    }

    let tasks = Array.from(mergedByAgent.values());

    // Fallback when LLM returns empty tasks for non-trivial code files without an explicit skipReason
    if (tasks.length === 0 && !rawPlan.skipReason) {
      const codeFiles = context.diffFiles.map((f) => f.filename).filter(isCodeFile);
      const targetFiles =
        codeFiles.length > 0 ? codeFiles : context.diffFiles.map((f) => f.filename);
      if (targetFiles.length > 0) {
        tasks = enabledSpecialists.map((agent) => ({
          agent,
          files: targetFiles,
          priority: 'medium',
          rationale: `Fallback assignment for ${agent} review on changed PR files.`,
        }));
      }
    }

    return {
      summary: rawPlan.summary,
      riskLevel: rawPlan.riskLevel,
      ...(rawPlan.skipReason !== undefined ? { skipReason: rawPlan.skipReason } : {}),
      tasks,
    };
  }
}
