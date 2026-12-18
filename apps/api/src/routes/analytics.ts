import type { Severity } from '@reviewmesh/shared';
import { ReviewRunModel, FindingModel, RepositoryModel } from '@reviewmesh/shared';
import type { AppFastifyInstance } from '../app.js';

interface RunStats {
  totalRuns: number;
  completedRuns: number;
  failedRuns: number;
  avgDuration: number | null;
  avgTokens: number | null;
  totalCost: number;
}

interface OverviewRunStats extends RunStats {
  partialRuns: number;
  queuedRuns: number;
  reviewingRuns: number;
}

interface FindingStats {
  totalFindings: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  infoCount: number;
  verifiedCount: number;
  fixedCount: number;
}

export function registerAnalyticsRoutes(app: AppFastifyInstance): void {
  // Get comprehensive analytics overview
  app.get('/api/analytics', async (request, reply) => {
    try {
      const [runStats, findingStats, findingsByAgent, timeSeriesData] = await Promise.all([
        ReviewRunModel.aggregate<OverviewRunStats>([
          {
            $group: {
              _id: null,
              totalRuns: { $sum: 1 },
              completedRuns: {
                $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] },
              },
              failedRuns: {
                $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] },
              },
              partialRuns: { $sum: { $cond: [{ $eq: ['$status', 'partial'] }, 1, 0] } },
              queuedRuns: { $sum: { $cond: [{ $eq: ['$status', 'queued'] }, 1, 0] } },
              reviewingRuns: { $sum: { $cond: [{ $eq: ['$status', 'reviewing'] }, 1, 0] } },
              avgDuration: { $avg: '$durationMs' },
              avgTokens: { $avg: '$totalTokens' },
              totalCost: { $sum: '$estimatedCostUsd' },
            },
          },
        ]),
        FindingModel.aggregate<FindingStats>([
          {
            $group: {
              _id: null,
              totalFindings: { $sum: 1 },
              criticalCount: {
                $sum: { $cond: [{ $eq: ['$severity', 'critical'] }, 1, 0] },
              },
              highCount: {
                $sum: { $cond: [{ $eq: ['$severity', 'high'] }, 1, 0] },
              },
              mediumCount: {
                $sum: { $cond: [{ $eq: ['$severity', 'medium'] }, 1, 0] },
              },
              lowCount: {
                $sum: { $cond: [{ $eq: ['$severity', 'low'] }, 1, 0] },
              },
              infoCount: {
                $sum: { $cond: [{ $eq: ['$severity', 'info'] }, 1, 0] },
              },
              verifiedCount: {
                $sum: { $cond: ['$verified', 1, 0] },
              },
              fixedCount: {
                $sum: { $cond: [{ $eq: ['$fixStatus', 'fixed'] }, 1, 0] },
              },
            },
          },
        ]),
        FindingModel.aggregate<{ _id: string; count: number }>([
          {
            $group: {
              _id: '$agent',
              count: { $sum: 1 },
            },
          },
          {
            $sort: { count: -1 },
          },
        ]),
        ReviewRunModel.aggregate<{ _id: string; reviews: number; findings: number }>([
          {
            $match: {
              createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
            },
          },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
              reviews: { $sum: 1 },
              findings: {
                $sum: {
                  $add: [
                    { $ifNull: ['$severityCounts.critical', 0] },
                    { $ifNull: ['$severityCounts.high', 0] },
                    { $ifNull: ['$severityCounts.medium', 0] },
                    { $ifNull: ['$severityCounts.low', 0] },
                    { $ifNull: ['$severityCounts.info', 0] },
                  ],
                },
              },
            },
          },
          {
            $sort: { _id: 1 },
          },
        ]),
      ]);

      const runData = runStats[0] ?? {
        totalRuns: 0,
        completedRuns: 0,
        failedRuns: 0,
        partialRuns: 0,
        queuedRuns: 0,
        reviewingRuns: 0,
        avgDuration: 0,
        avgTokens: 0,
        totalCost: 0,
      };

      const findingData = findingStats[0] ?? {
        totalFindings: 0,
        criticalCount: 0,
        highCount: 0,
        mediumCount: 0,
        lowCount: 0,
        infoCount: 0,
        verifiedCount: 0,
        fixedCount: 0,
      };

      const findingsBySeverity = {
        critical: findingData.criticalCount,
        high: findingData.highCount,
        medium: findingData.mediumCount,
        low: findingData.lowCount,
        info: findingData.infoCount,
      };

      const findingsByAgentObj: Record<string, number> = {};
      findingsByAgent.forEach((item) => {
        findingsByAgentObj[item._id] = item.count;
      });

      const reviewsByStatus = {
        completed: runData.completedRuns,
        failed: runData.failedRuns,
        partial: runData.partialRuns,
        queued: runData.queuedRuns,
        reviewing: runData.reviewingRuns,
      };

      void reply.send({
        totalReviews: runData.totalRuns,
        totalFindings: findingData.totalFindings,
        verifiedFindings: findingData.verifiedCount,
        avgReviewDuration: Math.round(runData.avgDuration ?? 0),
        avgTokensPerReview: Math.round(runData.avgTokens ?? 0),
        findingsBySeverity,
        findingsByAgent: findingsByAgentObj,
        reviewsByStatus,
        fixedFindings: findingData.fixedCount,
        timeSeriesData: timeSeriesData.map((item) => ({
          date: item._id,
          reviews: item.reviews,
          findings: item.findings || 0,
        })),
      });
    } catch (error) {
      request.log.error({ err: error }, 'Failed to get analytics overview');
      void reply.code(500).send({ error: 'Failed to get analytics overview' });
    }
  });

  // Get analytics summary
  app.get('/api/analytics/summary', async (request, reply) => {
    try {
      const [repoCount, runStats, findingStats] = await Promise.all([
        RepositoryModel.countDocuments(),
        ReviewRunModel.aggregate<RunStats>([
          {
            $group: {
              _id: null,
              totalRuns: { $sum: 1 },
              completedRuns: {
                $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] },
              },
              failedRuns: {
                $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] },
              },
              avgDuration: { $avg: '$durationMs' },
              totalCost: { $sum: '$estimatedCostUsd' },
            },
          },
        ]),
        FindingModel.aggregate<FindingStats>([
          {
            $group: {
              _id: null,
              totalFindings: { $sum: 1 },
              criticalCount: {
                $sum: { $cond: [{ $eq: ['$severity', 'critical'] }, 1, 0] },
              },
              highCount: {
                $sum: { $cond: [{ $eq: ['$severity', 'high'] }, 1, 0] },
              },
              mediumCount: {
                $sum: { $cond: [{ $eq: ['$severity', 'medium'] }, 1, 0] },
              },
              lowCount: {
                $sum: { $cond: [{ $eq: ['$severity', 'low'] }, 1, 0] },
              },
              infoCount: {
                $sum: { $cond: [{ $eq: ['$severity', 'info'] }, 1, 0] },
              },
              verifiedCount: {
                $sum: { $cond: ['$verified', 1, 0] },
              },
              fixedCount: {
                $sum: { $cond: [{ $eq: ['$fixStatus', 'fixed'] }, 1, 0] },
              },
            },
          },
        ]),
      ]);

      const runData = runStats[0] ?? {
        totalRuns: 0,
        completedRuns: 0,
        failedRuns: 0,
        avgDuration: 0,
        totalCost: 0,
      };

      const findingData = findingStats[0] ?? {
        totalFindings: 0,
        criticalCount: 0,
        highCount: 0,
        mediumCount: 0,
        lowCount: 0,
        infoCount: 0,
        verifiedCount: 0,
        fixedCount: 0,
      };

      void reply.send({
        summary: {
          repositories: repoCount,
          totalRuns: runData.totalRuns,
          completedRuns: runData.completedRuns,
          failedRuns: runData.failedRuns,
          avgDurationMs: Math.round(runData.avgDuration ?? 0),
          totalCostUsd: runData.totalCost,
          totalFindings: findingData.totalFindings,
          severityCounts: {
            critical: findingData.criticalCount,
            high: findingData.highCount,
            medium: findingData.mediumCount,
            low: findingData.lowCount,
            info: findingData.infoCount,
          },
          verifiedFindings: findingData.verifiedCount,
          fixedFindings: findingData.fixedCount,
        },
      });
    } catch (error) {
      request.log.error({ err: error }, 'Failed to get analytics summary');
      void reply.code(500).send({ error: 'Failed to get analytics summary' });
    }
  });

  // Get findings by severity over time
  app.get<{
    Querystring: {
      days?: string;
    };
  }>('/api/analytics/findings-timeline', async (request, reply) => {
    try {
      const days = parseInt(request.query.days ?? '30', 10);
      const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

      const timeline = await FindingModel.aggregate<{
        _id: { date: string; severity: Severity };
        count: number;
      }>([
        {
          $match: {
            createdAt: { $gte: startDate },
          },
        },
        {
          $group: {
            _id: {
              date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
              severity: '$severity',
            },
            count: { $sum: 1 },
          },
        },
        {
          $sort: { '_id.date': 1 },
        },
      ]);

      // Transform to chart-friendly format
      const dateMap = new Map<string, Record<string, number>>();

      for (const item of timeline) {
        const date = item._id.date;
        const severity = item._id.severity;

        const counts = dateMap.get(date) ?? { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
        counts[severity] = item.count;
        dateMap.set(date, counts);
      }

      const data = Array.from(dateMap.entries()).map(([date, counts]) => ({
        date,
        ...counts,
      }));

      void reply.send({ timeline: data });
    } catch (error) {
      request.log.error({ err: error }, 'Failed to get findings timeline');
      void reply.code(500).send({ error: 'Failed to get findings timeline' });
    }
  });

  // Get findings by category
  app.get('/api/analytics/findings-by-category', async (request, reply) => {
    try {
      const categoryStats = await FindingModel.aggregate<{
        _id: string;
        count: number;
        verifiedCount: number;
      }>([
        {
          $group: {
            _id: '$category',
            count: { $sum: 1 },
            verifiedCount: {
              $sum: { $cond: ['$verified', 1, 0] },
            },
          },
        },
        {
          $sort: { count: -1 },
        },
      ]);

      void reply.send({
        categories: categoryStats.map((c) => ({
          category: c._id,
          count: c.count,
          verifiedCount: c.verifiedCount,
        })),
      });
    } catch (error) {
      request.log.error({ err: error }, 'Failed to get findings by category');
      void reply.code(500).send({ error: 'Failed to get findings by category' });
    }
  });

  // Get top repositories by findings
  app.get<{
    Querystring: {
      limit?: string;
    };
  }>('/api/analytics/top-repos', async (request, reply) => {
    try {
      const limit = Math.min(parseInt(request.query.limit ?? '10', 10), 50);

      const topRepos = await FindingModel.aggregate<{
        _id: { toString(): string };
        repo: { fullName: string };
        totalFindings: number;
        criticalCount: number;
        highCount: number;
      }>([
        {
          $group: {
            _id: '$repositoryId',
            totalFindings: { $sum: 1 },
            criticalCount: {
              $sum: { $cond: [{ $eq: ['$severity', 'critical'] }, 1, 0] },
            },
            highCount: {
              $sum: { $cond: [{ $eq: ['$severity', 'high'] }, 1, 0] },
            },
          },
        },
        {
          $sort: { totalFindings: -1 },
        },
        {
          $limit: limit,
        },
        {
          $lookup: {
            from: 'repositories',
            localField: '_id',
            foreignField: '_id',
            as: 'repo',
          },
        },
        {
          $unwind: '$repo',
        },
      ]);

      void reply.send({
        repositories: topRepos.map((r) => ({
          id: r._id.toString(),
          name: r.repo.fullName,
          totalFindings: r.totalFindings,
          criticalCount: r.criticalCount,
          highCount: r.highCount,
        })),
      });
    } catch (error) {
      request.log.error({ err: error }, 'Failed to get top repos');
      void reply.code(500).send({ error: 'Failed to get top repos' });
    }
  });
}
