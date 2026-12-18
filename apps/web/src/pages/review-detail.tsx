import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { runsAPI } from '@/lib/api-client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SeverityChip } from '@/design-system/severity-chip';
import { Badge } from '@/components/ui/badge';
import { formatDuration, formatNumber } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Clock, Zap, CheckCircle, XCircle, AlertCircle } from 'lucide-react';

export function ReviewDetailPage() {
  const { runId = '' } = useParams<{ runId: string }>();
  const {
    data: run,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ['run', runId],
    queryFn: () => runsAPI.get(runId),
    enabled: Boolean(runId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'queued' || status === 'reviewing' ? 3000 : false;
    },
  });

  if (isLoading) {
    return <div className="text-center py-16">Loading review...</div>;
  }

  if (!run) {
    return (
      <section className="space-y-4 py-12 text-center">
        <p role="alert">{error?.message ?? 'Review not found'}</p>
        <Button
          onClick={() => {
            void refetch();
          }}
        >
          Try again
        </Button>
      </section>
    );
  }
  const statusConfig = {
    completed: { icon: CheckCircle, color: 'text-primary', label: 'Completed' },
    reviewing: { icon: Zap, color: 'text-warning', label: 'Reviewing' },
    failed: { icon: XCircle, color: 'text-danger', label: 'Failed' },
    partial: { icon: AlertCircle, color: 'text-warning', label: 'Partial' },
    queued: { icon: Clock, color: 'text-neutral-500', label: 'Queued' },
  };

  const StatusIcon = statusConfig[run.status].icon;

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <Link to="/runs" className="text-sm font-medium hover:underline">
        ← Review runs
      </Link>
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-3xl font-bold">PR #{run.prNumber}</h1>
          <p className="text-neutral-600 dark:text-neutral-400 mt-1">
            {run.pullRequest?.title ?? run.repository?.fullName}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusIcon className={`h-5 w-5 ${statusConfig[run.status].color}`} />
          <Badge variant="outline">{statusConfig[run.status].label}</Badge>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium text-neutral-600">Duration</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">
              {run.durationMs ? formatDuration(run.durationMs) : 'N/A'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium text-neutral-600">Findings</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{run.findings.length}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium text-neutral-600">Tokens</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">
              {run.totalTokens ? formatNumber(run.totalTokens) : 'N/A'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium text-neutral-600">Files Changed</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{run.diffSummary?.totalFiles || 0}</p>
          </CardContent>
        </Card>
      </div>

      {/* Plan */}
      {run.plan && (
        <Card>
          <CardHeader>
            <CardTitle>Review Plan</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-neutral-600 dark:text-neutral-400 mb-4">{run.plan.summary}</p>
            <div className="space-y-2">
              {run.plan.tasks.map((task, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-3 p-3 bg-neutral-50 dark:bg-neutral-900 rounded"
                >
                  <Badge variant="outline">{task.agent}</Badge>
                  <div className="flex-1">
                    <p className="text-sm">{task.rationale}</p>
                    <p className="text-xs text-neutral-500 mt-1">{task.files.length} files</p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Findings */}
      {run.findings.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Findings ({run.findings.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {run.findings.map((finding) => (
                <div
                  key={finding.id}
                  className="flex items-start gap-4 p-4 border border-border dark:border-border-dark rounded-lg"
                >
                  <SeverityChip severity={finding.severity} />
                  <div className="flex-1">
                    <div className="flex items-start justify-between mb-2">
                      <div>
                        <p className="font-medium">{finding.message}</p>
                        <p className="text-sm text-neutral-500 mt-1">
                          {finding.file}:{finding.line} • {finding.agent}
                        </p>
                      </div>
                      {finding.verified && (
                        <Badge variant="success" className="ml-2">
                          ✅ Verified
                        </Badge>
                      )}
                    </div>
                    {finding.evidence && (
                      <pre className="text-xs bg-neutral-100 dark:bg-neutral-900 p-2 rounded mt-2 overflow-x-auto">
                        {finding.evidence}
                      </pre>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
