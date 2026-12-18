import { useQuery } from '@tanstack/react-query';
import { runsAPI } from '@/lib/api-client';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/empty-state';
import {
  Activity,
  Clock,
  AlertCircle,
  CheckCircle2,
  XCircle,
  GitPullRequest,
  FileText,
  Zap,
  RefreshCw,
} from 'lucide-react';
import { formatDate, formatDuration } from '@/lib/utils';
import { Link, useSearchParams } from 'react-router-dom';

const statusConfig = {
  completed: {
    icon: CheckCircle2,
    color: 'text-green-500',
    bgColor: 'bg-green-50 dark:bg-green-950',
    label: 'Completed',
  },
  partial: {
    icon: AlertCircle,
    color: 'text-yellow-500',
    bgColor: 'bg-yellow-50 dark:bg-yellow-950',
    label: 'Partial',
  },
  failed: {
    icon: XCircle,
    color: 'text-red-500',
    bgColor: 'bg-red-50 dark:bg-red-950',
    label: 'Failed',
  },
  reviewing: {
    icon: Activity,
    color: 'text-blue-500',
    bgColor: 'bg-blue-50 dark:bg-blue-950',
    label: 'Reviewing',
  },
  queued: {
    icon: Clock,
    color: 'text-gray-500',
    bgColor: 'bg-gray-50 dark:bg-gray-950',
    label: 'Queued',
  },
};

const severityColors = {
  critical: 'bg-red-500',
  high: 'bg-orange-500',
  medium: 'bg-yellow-500',
  low: 'bg-blue-500',
  info: 'bg-gray-500',
};

export function RunsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const pageSize = 20;
  const requestedPage = Number(searchParams.get('page'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const offset = (page - 1) * pageSize;
  const changePage = (nextPage: number) => {
    const next = new URLSearchParams(searchParams);
    next.set('page', String(nextPage));
    setSearchParams(next);
  };
  const repoId = searchParams.get('repoId');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['runs', repoId, page],
    queryFn: () => runsAPI.list({ ...(repoId ? { repoId } : {}), limit: pageSize, offset }),
    refetchInterval: 5000, // Refresh every 5 seconds
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="text-center space-y-4">
          <Activity className="h-12 w-12 animate-pulse text-primary mx-auto" />
          <p className="text-neutral-600 dark:text-neutral-400">Loading review runs...</p>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <p role="alert" className="py-12">
        Could not load review runs. {error.message}
      </p>
    );
  }

  const runs = data?.runs ?? [];

  if (runs.length === 0) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold">Review Runs</h1>
          <p className="text-neutral-600 dark:text-neutral-400 mt-2">
            View all code review runs and their results
          </p>
        </div>
        {page > 1 && (
          <button
            type="button"
            onClick={() => {
              changePage(page - 1);
            }}
          >
            ← Previous page
          </button>
        )}
        <EmptyState
          icon={<Activity className="h-16 w-16" />}
          title="No review runs on this page"
          description="Create a pull request in a monitored repository to trigger a review"
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Review Runs</h1>
          <p className="text-neutral-600 dark:text-neutral-400 mt-2">
            {data?.total ?? 0} review {data?.total === 1 ? 'run' : 'runs'}{' '}
            {repoId ? 'for this repository' : 'across all repositories'}
          </p>
        </div>
        <button
          onClick={() => {
            void refetch();
          }}
          className="px-4 py-2 border border-border dark:border-border-dark rounded-lg hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors flex items-center gap-2"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>

      {/* Runs List */}
      <div className="space-y-4">
        {runs.map((run) => {
          const config = statusConfig[run.status];
          const StatusIcon = config.icon;
          const totalFindings = run.severityCounts
            ? Object.values(run.severityCounts).reduce((a, b) => a + b, 0)
            : 0;

          return (
            <Link className="block" key={run.id} to={`/runs/${run.id}`}>
              <Card className="hover:shadow-lg transition-all duration-200 cursor-pointer">
                <CardContent className="p-6">
                  <div className="flex items-start gap-3 sm:gap-6">
                    {/* Status Icon */}
                    <div className={`p-3 rounded-full ${config.bgColor}`}>
                      <StatusIcon className={`h-6 w-6 ${config.color}`} />
                    </div>

                    {/* Main Content */}
                    <div className="min-w-0 flex-1 space-y-4">
                      {/* Header */}
                      <div className="flex items-start justify-between">
                        <div className="space-y-1">
                          <div className="flex items-center gap-3">
                            <h3 className="text-lg font-semibold flex flex-wrap items-center gap-2 break-all">
                              <GitPullRequest className="h-5 w-5 text-neutral-500" />
                              PR #{run.prNumber}
                              {run.repository && (
                                <span className="text-neutral-500 font-normal text-base">
                                  in {run.repository.fullName}
                                </span>
                              )}
                            </h3>
                          </div>
                          {run.summary && (
                            <p className="text-sm text-neutral-600 dark:text-neutral-400 line-clamp-2">
                              {run.summary}
                            </p>
                          )}
                        </div>
                        <Badge
                          variant={
                            run.status === 'completed'
                              ? 'success'
                              : run.status === 'failed'
                                ? 'danger'
                                : 'outline'
                          }
                          className="ml-4"
                        >
                          {config.label}
                        </Badge>
                      </div>

                      {/* Stats Grid */}
                      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                        {/* Findings */}
                        <div className="space-y-1">
                          <div className="text-xs text-neutral-500 flex items-center gap-1">
                            <AlertCircle className="h-3 w-3" />
                            Findings
                          </div>
                          <p className="text-xl font-bold">{totalFindings}</p>
                        </div>

                        {/* Duration */}
                        <div className="space-y-1">
                          <div className="text-xs text-neutral-500 flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            Duration
                          </div>
                          <p className="text-xl font-bold">
                            {run.durationMs ? formatDuration(run.durationMs) : 'N/A'}
                          </p>
                        </div>

                        {/* Tokens */}
                        <div className="space-y-1">
                          <div className="text-xs text-neutral-500 flex items-center gap-1">
                            <Zap className="h-3 w-3" />
                            Tokens
                          </div>
                          <p className="text-xl font-bold">
                            {run.totalTokens ? (run.totalTokens / 1000).toFixed(1) + 'k' : '0'}
                          </p>
                        </div>

                        {/* Commit */}
                        <div className="space-y-1">
                          <div className="text-xs text-neutral-500 flex items-center gap-1">
                            <FileText className="h-3 w-3" />
                            Commit
                          </div>
                          <p className="text-sm font-mono font-bold">
                            {run.headSha.substring(0, 7)}
                          </p>
                        </div>

                        {/* Time */}
                        <div className="space-y-1">
                          <div className="text-xs text-neutral-500 flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            Created
                          </div>
                          <p className="text-sm font-medium">{formatDate(run.createdAt)}</p>
                        </div>
                      </div>

                      {/* Severity Breakdown */}
                      {run.severityCounts && totalFindings > 0 && (
                        <div className="flex flex-wrap items-center gap-4">
                          <span className="text-xs text-neutral-500 font-medium">Severity:</span>
                          <div className="flex flex-wrap gap-3">
                            {(['critical', 'high', 'medium', 'low', 'info'] as const).map(
                              (severity) => {
                                const count = run.severityCounts?.[severity] || 0;
                                if (count === 0) return null;
                                return (
                                  <div key={severity} className="flex items-center gap-1.5">
                                    <div
                                      className={`w-2 h-2 rounded-full ${severityColors[severity]}`}
                                    />
                                    <span className="text-xs font-medium capitalize">
                                      {severity}
                                    </span>
                                    <span className="text-xs font-bold">{count}</span>
                                  </div>
                                );
                              },
                            )}
                          </div>
                        </div>
                      )}

                      {/* Error Message */}
                      {run.error && (
                        <div className="p-3 bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-800 rounded-lg">
                          <div className="flex items-start gap-2">
                            <XCircle className="h-4 w-4 text-red-500 mt-0.5 flex-shrink-0" />
                            <p className="text-sm text-red-700 dark:text-red-300">{run.error}</p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>

      {/* Pagination */}
      {data && (page > 1 || data.total > pageSize) && (
        <nav
          aria-label="Review run pages"
          className="flex flex-wrap items-center justify-center gap-3 pt-4"
        >
          <button
            type="button"
            className="rounded-lg border px-4 py-2 disabled:opacity-40"
            disabled={page === 1}
            onClick={() => {
              changePage(page - 1);
            }}
          >
            Previous
          </button>
          <span className="text-sm">
            {offset + 1}–{offset + runs.length} of {data.total}
          </span>
          <button
            type="button"
            className="rounded-lg border px-4 py-2 disabled:opacity-40"
            disabled={offset + pageSize >= data.total}
            onClick={() => {
              changePage(page + 1);
            }}
          >
            Next
          </button>
        </nav>
      )}
    </div>
  );
}
