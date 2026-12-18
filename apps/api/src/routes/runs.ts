import type { Queue } from 'bullmq';
import { ReviewRunModel, FindingModel, AgentStepModel } from '@reviewmesh/shared';
import type { AppFastifyInstance } from '../app.js';

export interface RunRouteDeps {
  reviewQueue: Queue;
}

export function registerRunRoutes(app: AppFastifyInstance, deps: RunRouteDeps): void {
  // List runs with pagination and filtering
  app.get<{
    Querystring: {
      repositoryId?: string;
      status?: string;
      limit?: string;
      offset?: string;
    };
  }>('/api/runs', async (request, reply) => {
    try {
      const { repositoryId, status, limit = '20', offset = '0' } = request.query;

      const filter: Record<string, unknown> = {};
      if (repositoryId) filter.repositoryId = repositoryId;
      if (status) filter.status = status;

      const limitNum = Number(limit);
      const offsetNum = Number(offset);
      if (
        !Number.isSafeInteger(limitNum) ||
        limitNum < 1 ||
        limitNum > 100 ||
        !Number.isSafeInteger(offsetNum) ||
        offsetNum < 0
      ) {
        void reply.code(400).send({ error: 'Invalid review run pagination' });
        return;
      }

      const [runs, total] = await Promise.all([
        ReviewRunModel.find(filter)
          .sort({ createdAt: -1, _id: -1 })
          .skip(offsetNum)
          .limit(limitNum)
          .populate('repositoryId', 'owner name fullName')
          .populate<{ pullRequestId: { title: string } | null }>('pullRequestId', 'title')
          .lean(),
        ReviewRunModel.countDocuments(filter),
      ]);

      void reply.send({
        runs: runs.map((r) => {
          const repo = r.repositoryId as unknown as {
            _id: unknown;
            owner: string;
            name: string;
            fullName: string;
          } | null;
          return {
            id: r._id.toString(),
            traceId: r.traceId,
            repository: repo
              ? {
                  id: (repo._id as { toString: () => string }).toString(),
                  owner: repo.owner,
                  name: repo.name,
                  fullName: repo.fullName,
                }
              : null,
            prNumber: r.prNumber,
            prTitle: r.pullRequestId?.title,
            headSha: r.headSha,
            status: r.status,
            summary: r.summary,
            severityCounts: r.severityCounts,
            totalTokens: r.totalTokens,
            estimatedCostUsd: r.estimatedCostUsd,
            durationMs: r.durationMs,
            error: r.error,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
          };
        }),
        total,
        limit: limitNum,
        offset: offsetNum,
      });
    } catch (error) {
      request.log.error({ err: error }, 'Failed to list runs');
      void reply.code(500).send({ error: 'Failed to list runs' });
    }
  });

  // Get run detail with findings and steps
  app.get<{ Params: { id: string } }>('/api/runs/:id', async (request, reply) => {
    try {
      const run = await ReviewRunModel.findById(request.params.id)
        .populate('repositoryId', 'owner name fullName')
        .populate('pullRequestId', 'number title url baseBranch headBranch')
        .lean();

      if (!run) {
        void reply.code(404).send({ error: 'Run not found' });
        return;
      }

      const [findings, steps] = await Promise.all([
        FindingModel.find({ runId: run._id }).sort({ severity: 1, line: 1 }).lean(),
        AgentStepModel.find({ runId: run._id }).sort({ createdAt: 1, _id: 1 }).lean(),
      ]);

      const repo = run.repositoryId as unknown as {
        _id: unknown;
        owner: string;
        name: string;
        fullName: string;
      } | null;
      const pr = run.pullRequestId as unknown as {
        _id: unknown;
        number: number;
        title: string;
        url: string;
        baseBranch: string;
        headBranch: string;
      } | null;

      void reply.send({
        run: {
          id: run._id.toString(),
          traceId: run.traceId,
          repository: repo
            ? {
                id: (repo._id as { toString: () => string }).toString(),
                owner: repo.owner,
                name: repo.name,
                fullName: repo.fullName,
              }
            : null,
          pullRequest: pr
            ? {
                id: (pr._id as { toString: () => string }).toString(),
                number: pr.number,
                title: pr.title,
                url: pr.url,
                baseBranch: pr.baseBranch,
                headBranch: pr.headBranch,
              }
            : null,
          prNumber: run.prNumber,
          headSha: run.headSha,
          status: run.status,
          plan: run.plan,
          summary: run.summary,
          diffSummary: run.diffSummary,
          severityCounts: run.severityCounts,
          totalTokens: run.totalTokens,
          estimatedCostUsd: run.estimatedCostUsd,
          durationMs: run.durationMs,
          githubReviewId: run.githubReviewId,
          githubCheckRunId: run.githubCheckRunId,
          githubPublication: run.githubPublication,
          fixPrNumber: run.fixPrNumber,
          fixPrUrl: run.fixPrUrl,
          error: run.error,
          createdAt: run.createdAt,
          updatedAt: run.updatedAt,
        },
        findings: findings.map((f) => ({
          id: f._id.toString(),
          agent: f.agent,
          file: f.file,
          line: f.line,
          endLine: f.endLine,
          severity: f.severity,
          category: f.category,
          message: f.message,
          confidence: f.confidence,
          evidence: f.evidence,
          suggestedFix: f.suggestedFix,
          ruleId: f.ruleId,
          verified: f.verified,
          postedToGitHub: f.postedToGitHub,
          fixStatus: f.fixStatus,
          createdAt: f.createdAt,
        })),
        steps: steps.map((s) => ({
          id: s._id.toString(),
          stepNumber: s.stepNumber,
          agent: s.agent,
          actionType: s.actionType,
          toolName: s.toolName,
          status: s.status,
          inputSummary: s.inputSummary,
          outputSummary: s.outputSummary,
          tokensUsed: s.tokensUsed,
          durationMs: s.durationMs,
          error: s.error,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
        })),
      });
    } catch (error) {
      request.log.error({ err: error, id: request.params.id }, 'Failed to get run');
      void reply.code(500).send({ error: 'Failed to get run' });
    }
  });

  // Retry a failed run
  app.post<{ Params: { id: string } }>('/api/runs/:id/retry', async (request, reply) => {
    try {
      const run = await ReviewRunModel.findById(request.params.id)
        .populate('pullRequestId', 'number title url baseBranch headBranch headSha')
        .lean();

      if (!run) {
        void reply.code(404).send({ error: 'Run not found' });
        return;
      }

      if (run.status !== 'failed') {
        void reply.code(400).send({ error: 'Only failed runs can be retried' });
        return;
      }

      const pr = run.pullRequestId as unknown as {
        _id: unknown;
        number: number;
        title: string;
        url: string;
        baseBranch: string;
        headBranch: string;
        headSha: string;
      } | null;

      if (!pr) {
        void reply.code(400).send({ error: 'Pull request data not found' });
        return;
      }

      // Add job to queue
      await deps.reviewQueue.add(
        'review-pull-request',
        {
          repositoryId: run.repositoryId.toString(),
          pullRequestId: (pr._id as { toString: () => string }).toString(),
          prNumber: pr.number,
          headSha: pr.headSha,
          deliveryId: `retry-${run.deliveryId}-${Date.now()}`,
        },
        { jobId: `retry-${run.traceId}` },
      );

      void reply.send({ message: 'Run queued for retry' });
    } catch (error) {
      request.log.error({ err: error, id: request.params.id }, 'Failed to retry run');
      void reply.code(500).send({ error: 'Failed to retry run' });
    }
  });

  // Trigger fix for a specific run
  app.post<{ Params: { id: string } }>('/api/runs/:id/fix', async (request, reply) => {
    try {
      const run = await ReviewRunModel.findById(request.params.id).lean();

      if (!run) {
        void reply.code(404).send({ error: 'Run not found' });
        return;
      }

      // Check if there are fixable findings
      const fixableCount = await FindingModel.countDocuments({
        runId: run._id,
        severity: 'critical',
        verified: true,
        fixStatus: 'none',
      });

      if (fixableCount === 0) {
        void reply.code(400).send({ error: 'No fixable findings in this run' });
        return;
      }

      // Queue fix job
      await deps.reviewQueue.add(
        'fix-findings',
        {
          runId: run._id.toString(),
          traceId: run.traceId,
        },
        { jobId: `fix-${run.traceId}` },
      );

      void reply.send({ message: 'Fix job queued', fixableCount });
    } catch (error) {
      request.log.error({ err: error, id: request.params.id }, 'Failed to trigger fix');
      void reply.code(500).send({ error: 'Failed to trigger fix' });
    }
  });
}
