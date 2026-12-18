import {
  RepositoryModel,
  type RepositorySettings,
  type Severity,
  ReviewRunModel,
  FindingModel,
} from '@reviewmesh/shared';
import type { AppFastifyInstance } from '../app.js';

export function registerRepoRoutes(app: AppFastifyInstance): void {
  // List all repositories with stats
  app.get('/api/repos', async (request, reply) => {
    try {
      const repos = await RepositoryModel.find()
        .select(
          'githubRepoId owner name fullName defaultBranch settings lastIndexedSha createdAt updatedAt',
        )
        .sort({ updatedAt: -1 })
        .lean();

      // Fetch stats for each repository
      const reposWithStats = await Promise.all(
        repos.map(async (r) => {
          const [runStats, lastRun, findingStats] = await Promise.all([
            ReviewRunModel.aggregate<{
              totalRuns: number;
              avgDurationMs: number | null;
              totalTokens: number;
              totalCost: number;
            }>([
              { $match: { repositoryId: r._id } },
              {
                $group: {
                  _id: null,
                  totalRuns: { $sum: 1 },
                  avgDurationMs: { $avg: '$durationMs' },
                  totalTokens: { $sum: '$totalTokens' },
                  totalCost: { $sum: '$estimatedCostUsd' },
                },
              },
            ]),
            ReviewRunModel.findOne({ repositoryId: r._id })
              .sort({ createdAt: -1 })
              .select('createdAt status')
              .lean(),
            FindingModel.aggregate<{ _id: Severity; count: number }>([
              { $match: { repositoryId: r._id } },
              {
                $group: {
                  _id: '$severity',
                  count: { $sum: 1 },
                },
              },
            ]),
          ]);

          const stats = runStats[0] || {
            totalRuns: 0,
            avgDurationMs: 0,
            totalTokens: 0,
            totalCost: 0,
          };

          const findingCounts = {
            critical: 0,
            high: 0,
            medium: 0,
            low: 0,
            info: 0,
          };
          findingStats.forEach((f) => {
            findingCounts[f._id] = f.count;
          });

          return {
            id: r._id.toString(),
            githubRepoId: r.githubRepoId,
            owner: r.owner,
            name: r.name,
            fullName: r.fullName,
            defaultBranch: r.defaultBranch,
            settings: r.settings,
            lastIndexedSha: r.lastIndexedSha,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
            stats: {
              totalRuns: stats.totalRuns,
              avgDurationMs: Math.round(stats.avgDurationMs ?? 0),
              totalTokens: stats.totalTokens,
              totalCost: stats.totalCost,
              lastRunAt: lastRun?.createdAt,
              lastRunStatus: lastRun?.status,
              findingCounts,
              totalFindings:
                findingCounts.critical +
                findingCounts.high +
                findingCounts.medium +
                findingCounts.low +
                findingCounts.info,
            },
          };
        }),
      );

      void reply.send({
        repositories: reposWithStats,
      });
    } catch (error) {
      request.log.error({ err: error }, 'Failed to list repositories');
      void reply.code(500).send({ error: 'Failed to list repositories' });
    }
  });

  // Get single repository
  app.get<{ Params: { id: string } }>('/api/repos/:id', async (request, reply) => {
    try {
      const repo = await RepositoryModel.findById(request.params.id).lean();

      if (!repo) {
        void reply.code(404).send({ error: 'Repository not found' });
        return;
      }

      void reply.send({
        repository: {
          id: repo._id.toString(),
          githubRepoId: repo.githubRepoId,
          owner: repo.owner,
          name: repo.name,
          fullName: repo.fullName,
          defaultBranch: repo.defaultBranch,
          settings: repo.settings,
          lastIndexedSha: repo.lastIndexedSha,
          createdAt: repo.createdAt,
          updatedAt: repo.updatedAt,
        },
      });
    } catch (error) {
      request.log.error({ err: error, id: request.params.id }, 'Failed to get repository');
      void reply.code(500).send({ error: 'Failed to get repository' });
    }
  });

  // Update repository settings
  app.patch<{ Params: { id: string }; Body: Partial<RepositorySettings> }>(
    '/api/repos/:id/settings',
    async (request, reply) => {
      try {
        const updates = request.body;

        const repo = await RepositoryModel.findByIdAndUpdate(
          request.params.id,
          { $set: { settings: { ...updates } } },
          { new: true, runValidators: true },
        ).lean();

        if (!repo) {
          void reply.code(404).send({ error: 'Repository not found' });
          return;
        }

        void reply.send({
          repository: {
            id: repo._id.toString(),
            githubRepoId: repo.githubRepoId,
            owner: repo.owner,
            name: repo.name,
            fullName: repo.fullName,
            defaultBranch: repo.defaultBranch,
            settings: repo.settings,
            lastIndexedSha: repo.lastIndexedSha,
            createdAt: repo.createdAt,
            updatedAt: repo.updatedAt,
          },
        });
      } catch (error) {
        request.log.error(
          { err: error, id: request.params.id },
          'Failed to update repository settings',
        );
        void reply.code(500).send({ error: 'Failed to update repository settings' });
      }
    },
  );
}
