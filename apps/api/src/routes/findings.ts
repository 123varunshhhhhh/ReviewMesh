import { FindingModel } from '@reviewmesh/shared';
import type { AppFastifyInstance } from '../app.js';

export function registerFindingRoutes(app: AppFastifyInstance): void {
  // List findings with filtering
  app.get<{
    Querystring: {
      repositoryId?: string;
      runId?: string;
      severity?: string;
      category?: string;
      agent?: string;
      verified?: string;
      fixStatus?: string;
      limit?: string;
      offset?: string;
    };
  }>('/api/findings', async (request, reply) => {
    try {
      const {
        repositoryId,
        runId,
        severity,
        category,
        agent,
        verified,
        fixStatus,
        limit = '50',
        offset = '0',
      } = request.query;

      const filter: Record<string, unknown> = {};
      if (repositoryId) filter.repositoryId = repositoryId;
      if (runId) filter.runId = runId;
      if (severity) filter.severity = severity;
      if (category) filter.category = category;
      if (agent) filter.agent = agent;
      if (verified === 'true') filter.verified = true;
      if (verified === 'false') filter.verified = { $ne: true };
      if (fixStatus) filter.fixStatus = fixStatus;

      const limitNum = Math.min(Number(limit), 200);
      const offsetNum = Number(offset);
      if (
        !Number.isSafeInteger(limitNum) ||
        limitNum < 1 ||
        !Number.isSafeInteger(offsetNum) ||
        offsetNum < 0
      ) {
        void reply.code(400).send({ error: 'Invalid findings pagination' });
        return;
      }

      const [findings, total] = await Promise.all([
        FindingModel.find(filter)
          .sort({ createdAt: -1, _id: -1 })
          .skip(offsetNum)
          .limit(limitNum)
          .populate('repositoryId', 'owner name fullName')
          .populate('runId', 'traceId prNumber status')
          .lean(),
        FindingModel.countDocuments(filter),
      ]);

      void reply.send({
        findings: findings.map((f) => {
          const repo = f.repositoryId as unknown as {
            _id: unknown;
            owner: string;
            name: string;
            fullName: string;
          } | null;
          const run = f.runId as unknown as {
            _id: unknown;
            traceId: string;
            prNumber: number;
            status: string;
          } | null;

          return {
            id: f._id.toString(),
            repository: repo
              ? {
                  id: (repo._id as { toString: () => string }).toString(),
                  owner: repo.owner,
                  name: repo.name,
                  fullName: repo.fullName,
                }
              : null,
            run: run
              ? {
                  id: (run._id as { toString: () => string }).toString(),
                  traceId: run.traceId,
                  prNumber: run.prNumber,
                  status: run.status,
                }
              : null,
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
          };
        }),
        total,
        limit: limitNum,
        offset: offsetNum,
      });
    } catch (error) {
      request.log.error({ err: error }, 'Failed to list findings');
      void reply.code(500).send({ error: 'Failed to list findings' });
    }
  });

  // Get single finding
  app.get<{ Params: { id: string } }>('/api/findings/:id', async (request, reply) => {
    try {
      const finding = await FindingModel.findById(request.params.id)
        .populate('repositoryId', 'owner name fullName')
        .populate('runId', 'traceId prNumber status')
        .lean();

      if (!finding) {
        void reply.code(404).send({ error: 'Finding not found' });
        return;
      }

      const repo = finding.repositoryId as unknown as {
        _id: unknown;
        owner: string;
        name: string;
        fullName: string;
      } | null;
      const run = finding.runId as unknown as {
        _id: unknown;
        traceId: string;
        prNumber: number;
        status: string;
      } | null;

      void reply.send({
        finding: {
          id: finding._id.toString(),
          repository: repo
            ? {
                id: (repo._id as { toString: () => string }).toString(),
                owner: repo.owner,
                name: repo.name,
                fullName: repo.fullName,
              }
            : null,
          run: run
            ? {
                id: (run._id as { toString: () => string }).toString(),
                traceId: run.traceId,
                prNumber: run.prNumber,
                status: run.status,
              }
            : null,
          agent: finding.agent,
          file: finding.file,
          line: finding.line,
          endLine: finding.endLine,
          severity: finding.severity,
          category: finding.category,
          message: finding.message,
          confidence: finding.confidence,
          evidence: finding.evidence,
          suggestedFix: finding.suggestedFix,
          ruleId: finding.ruleId,
          verified: finding.verified,
          exploitTestCode: finding.exploitTestCode,
          exploitOutput: finding.exploitOutput,
          postedToGitHub: finding.postedToGitHub,
          fixStatus: finding.fixStatus,
          createdAt: finding.createdAt,
          updatedAt: finding.updatedAt,
        },
      });
    } catch (error) {
      request.log.error({ err: error, id: request.params.id }, 'Failed to get finding');
      void reply.code(500).send({ error: 'Failed to get finding' });
    }
  });
}
