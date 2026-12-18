import { useQuery } from '@tanstack/react-query';
import { reposAPI } from '@/lib/api-client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/empty-state';
import {
  GitFork,
  Clock,
  Activity,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Zap,
  FileCode,
} from 'lucide-react';
import { formatDate, formatDuration } from '@/lib/utils';
import { Link } from 'react-router-dom';

const severityColors = {
  critical: 'bg-red-500',
  high: 'bg-orange-500',
  medium: 'bg-yellow-500',
  low: 'bg-blue-500',
  info: 'bg-gray-500',
};

const statusIcons = {
  completed: { icon: CheckCircle2, color: 'text-green-500' },
  partial: { icon: AlertCircle, color: 'text-yellow-500' },
  failed: { icon: XCircle, color: 'text-red-500' },
  reviewing: { icon: Activity, color: 'text-blue-500' },
  queued: { icon: Clock, color: 'text-gray-500' },
};

export function ReposPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['repositories'],
    queryFn: () => reposAPI.list(),
    refetchInterval: 10000, // Refresh every 10 seconds
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="text-center space-y-4">
          <Activity className="h-12 w-12 animate-pulse text-primary mx-auto" />
          <p className="text-neutral-600 dark:text-neutral-400">Loading repositories...</p>
        </div>
      </div>
    );
  }

  if (error && !data) return <p role="alert">Could not load repositories. {error.message}</p>;

  const repos = data?.repositories || [];

  if (repos.length === 0) {
    const appSlug = import.meta.env.VITE_GITHUB_APP_SLUG || 'reviewmesh-dev-varun';
    const installUrl = `https://github.com/apps/${appSlug}/installations/new`;

    return (
      <EmptyState
        icon={<GitFork className="h-16 w-16" />}
        title="No repositories found"
        description="Install the ReviewMesh GitHub App on your repositories to get started"
        actionLabel="Install GitHub App"
        onAction={() => window.open(installUrl, '_blank')}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Repositories</h1>
          <p className="text-neutral-600 dark:text-neutral-400 mt-2">
            {repos.length} {repos.length === 1 ? 'repository' : 'repositories'} monitored with AI
            code review
          </p>
        </div>
        <button
          onClick={() => {
            const appSlug = import.meta.env.VITE_GITHUB_APP_SLUG || 'reviewmesh-dev-varun';
            window.open(`https://github.com/apps/${appSlug}/installations/new`, '_blank');
          }}
          className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary/90 transition-colors flex items-center gap-2"
        >
          <GitFork className="h-4 w-4" />
          Add Repository
        </button>
      </div>

      {/* Repository Cards */}
      <div className="grid grid-cols-1 gap-6">
        {repos.map((repo) => {
          const stats = repo.stats;
          const StatusIcon = stats?.lastRunStatus
            ? statusIcons[stats.lastRunStatus as keyof typeof statusIcons].icon
            : Activity;
          const statusColor = stats?.lastRunStatus
            ? statusIcons[stats.lastRunStatus as keyof typeof statusIcons].color
            : 'text-gray-500';

          return (
            <Card key={repo.id} className="hover:shadow-lg transition-all duration-200">
              <CardHeader>
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-neutral-100 dark:bg-neutral-800 rounded-lg">
                      <GitFork className="h-6 w-6 text-neutral-700 dark:text-neutral-300" />
                    </div>
                    <div>
                      <CardTitle className="text-xl flex items-center gap-2">
                        {repo.name}
                        {stats?.lastRunStatus && (
                          <StatusIcon className={`h-5 w-5 ${statusColor}`} />
                        )}
                      </CardTitle>
                      <CardDescription className="font-mono text-sm">
                        {repo.fullName}
                      </CardDescription>
                    </div>
                  </div>
                  <Badge variant="outline" className="text-xs">
                    <FileCode className="h-3 w-3 mr-1" />
                    {repo.defaultBranch}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Stats Grid */}
                {stats && (
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    {/* Total Reviews */}
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-neutral-600 dark:text-neutral-400 text-sm">
                        <Activity className="h-4 w-4" />
                        <span>Reviews</span>
                      </div>
                      <p className="text-2xl font-bold">{stats.totalRuns}</p>
                    </div>

                    {/* Total Findings */}
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-neutral-600 dark:text-neutral-400 text-sm">
                        <AlertCircle className="h-4 w-4" />
                        <span>Findings</span>
                      </div>
                      <p className="text-2xl font-bold">{stats.totalFindings}</p>
                    </div>

                    {/* Avg Duration */}
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-neutral-600 dark:text-neutral-400 text-sm">
                        <Clock className="h-4 w-4" />
                        <span>Avg Time</span>
                      </div>
                      <p className="text-2xl font-bold">
                        {stats.avgDurationMs ? formatDuration(stats.avgDurationMs) : 'N/A'}
                      </p>
                    </div>

                    {/* Total Tokens */}
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-neutral-600 dark:text-neutral-400 text-sm">
                        <Zap className="h-4 w-4" />
                        <span>Tokens</span>
                      </div>
                      <p className="text-2xl font-bold">
                        {stats.totalTokens ? (stats.totalTokens / 1000).toFixed(1) + 'k' : '0'}
                      </p>
                    </div>
                  </div>
                )}

                {/* Findings by Severity */}
                {stats && stats.totalFindings > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
                      Findings by Severity
                    </h4>
                    <div className="grid grid-cols-5 gap-2">
                      {(['critical', 'high', 'medium', 'low', 'info'] as const).map((severity) => {
                        const count = stats.findingCounts[severity] || 0;
                        return (
                          <div
                            key={severity}
                            className="flex flex-col items-center p-3 bg-neutral-50 dark:bg-neutral-800 rounded-lg"
                          >
                            <div
                              className={`w-3 h-3 rounded-full ${severityColors[severity]} mb-2`}
                            />
                            <span className="text-xs font-medium capitalize text-neutral-600 dark:text-neutral-400">
                              {severity}
                            </span>
                            <span className="text-lg font-bold">{count}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Last Run Info */}
                {stats?.lastRunAt && (
                  <div className="flex items-center justify-between p-3 bg-neutral-50 dark:bg-neutral-800 rounded-lg">
                    <div className="flex items-center gap-2 text-sm">
                      <Clock className="h-4 w-4 text-neutral-500" />
                      <span className="text-neutral-600 dark:text-neutral-400">Last reviewed:</span>
                      <span className="font-medium">{formatDate(stats.lastRunAt)}</span>
                    </div>
                    {stats.lastRunStatus && (
                      <Badge
                        variant={
                          stats.lastRunStatus === 'completed'
                            ? 'success'
                            : stats.lastRunStatus === 'failed'
                              ? 'danger'
                              : 'outline'
                        }
                      >
                        {stats.lastRunStatus}
                      </Badge>
                    )}
                  </div>
                )}

                {/* Enabled Agents */}
                <div className="space-y-2">
                  <h4 className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
                    Active Agents
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {repo.settings.enabledAgents.map((agent) => (
                      <Badge key={agent} variant="outline" className="text-xs font-mono">
                        {agent}
                      </Badge>
                    ))}
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex gap-2 pt-2">
                  <Link
                    to={`/runs?repoId=${repo.id}`}
                    className="flex-1 px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary/90 transition-colors text-center text-sm font-medium"
                  >
                    View Runs
                  </Link>
                  <Link
                    to={`/findings?repoId=${repo.id}`}
                    className="flex-1 px-4 py-2 border border-border dark:border-border-dark rounded-lg hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors text-center text-sm font-medium"
                  >
                    View Findings
                  </Link>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
