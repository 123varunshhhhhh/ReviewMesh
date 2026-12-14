import { RepositoryModel, type RepositorySettings } from '@reviewmesh/shared';
import type { AppFastifyInstance } from '../app.js';

export function registerRepoRoutes(app: AppFastifyInstance): void {
  // List all repositories
  app.get('/api/repos', async (request, reply) => {
    try {
      const repos = await RepositoryModel.find()
        .select('githubRepoId owner name fullName defaultBranch settings lastIndexedSha createdAt updatedAt')
        .sort({ updatedAt: -1 })
        .lean();

      void reply.send({
        repositories: repos.map((r) => ({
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
        })),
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
          { $set: { 'settings': { ...updates } } },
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
        request.log.error({ err: error, id: request.params.id }, 'Failed to update repository settings');
        void reply.code(500).send({ error: 'Failed to update repository settings' });
      }
    },
  );
}
