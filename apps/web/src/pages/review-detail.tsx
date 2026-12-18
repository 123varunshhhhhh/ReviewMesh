import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { runsAPI } from '@/lib/api-client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SeverityChip } from '@/design-system/severity-chip';
import { Badge } from '@/components/ui/badge';
import { formatDateTime, formatDuration, formatNumber, formatPercent } from '@/lib/utils';
import { ReviewActivity } from '@/components/review-activity';
import { Button } from '@/components/ui/button';
import { GitPullRequest } from 'lucide-react';
import { GitHubReview } from '@/components/github-review';
import { PageHeading, RunStatus } from '@/components/workspace';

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
      const data = query.state.data;
      if (!data) return false;
      if (data.status === 'queued' || data.status === 'reviewing') return 3000;
      const waiting = !data.githubPublication || data.githubPublication.status === 'publishing';
      return waiting && Date.now() - Date.parse(data.updatedAt) < 5 * 60_000 ? 3000 : false;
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
  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <Link to="/runs" className="text-sm font-medium hover:underline">
        ← Review runs
      </Link>
      <PageHeading
        icon={GitPullRequest}
        title={run.pullRequest?.title ?? `Pull request #${run.prNumber}`}
        subtitle={`${run.repository?.fullName ?? 'Review run'} · PR #${run.prNumber}`}
      >
        <RunStatus status={run.status} />
      </PageHeading>
      <nav aria-label="Run sections" className="flex flex-wrap gap-2">
        <a href="#github-review" className="desk-action">
          GitHub review
        </a>
        <a href="#activity" className="desk-action">
          Agent activity
        </a>
        <a href="#run-findings" className="desk-action">
          Findings
        </a>
      </nav>

      <dl className="grid grid-cols-1 gap-3 rounded-xl border bg-white p-4 text-sm sm:grid-cols-2 lg:grid-cols-4 dark:border-border-dark dark:bg-neutral-900">
        <div>
          <dt className="text-neutral-500">Commit</dt>
          <dd className="break-all font-mono">{run.headSha}</dd>
        </div>
        <div>
          <dt className="text-neutral-500">Trace ID</dt>
          <dd className="break-all font-mono">{run.traceId}</dd>
        </div>
        <div>
          <dt className="text-neutral-500">Started</dt>
          <dd>
            <time dateTime={run.createdAt}>{formatDateTime(run.createdAt)}</time>
          </dd>
        </div>
        <div>
          <dt className="text-neutral-500">Updated</dt>
          <dd>
            <time dateTime={run.updatedAt}>{formatDateTime(run.updatedAt)}</time>
          </dd>
        </div>
      </dl>
      {run.pullRequest && (
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <a href={run.pullRequest.url} className="font-semibold underline">
            Open pull request on GitHub
          </a>
          <span className="break-all font-mono">
            {run.pullRequest.headBranch} → {run.pullRequest.baseBranch}
          </span>
          {run.fixPrUrl && (
            <a href={run.fixPrUrl} className="font-semibold underline">
              Open fix pull request
            </a>
          )}
        </div>
      )}
      {run.summary && (
        <p className="whitespace-pre-wrap rounded-xl border p-4 dark:border-border-dark">
          {run.summary}
        </p>
      )}
      {run.error && (
        <p role="alert" className="break-words rounded-xl border border-danger/30 p-4 text-danger">
          {run.error}
        </p>
      )}
      {error && <p role="status">Could not refresh this run. Showing the last saved activity.</p>}

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium text-neutral-600">Duration</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">
              {run.durationMs !== undefined ? formatDuration(run.durationMs) : 'N/A'}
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
              {run.totalTokens !== undefined ? formatNumber(run.totalTokens) : 'N/A'}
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

      <GitHubReview run={run} />
      <ReviewActivity key={run.id} run={run} />

      {run.diffSummary && (
        <Card>
          <details>
            <summary className="cursor-pointer font-semibold">
              Changed files · {run.diffSummary.totalFiles}
              <span className="ml-3 font-mono text-sm">
                +{run.diffSummary.totalAdditions} / −{run.diffSummary.totalDeletions}
              </span>
            </summary>
            {run.diffSummary.files?.length ? (
              <ul className="mt-4 divide-y divide-border dark:divide-border-dark">
                {run.diffSummary.files.map((file) => (
                  <li
                    key={file.filename}
                    className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm"
                  >
                    <code className="break-all">{file.filename}</code>
                    <span>
                      {file.status} · +{file.additions} / −{file.deletions} · {file.hunkCount} hunks
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-sm">File-level details are unavailable for this run.</p>
            )}
          </details>
        </Card>
      )}

      {/* Plan */}
      {run.plan && (
        <Card>
          <CardHeader>
            <CardTitle>Review plan · {run.plan.riskLevel} risk</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-neutral-600 dark:text-neutral-400 mb-4">{run.plan.summary}</p>
            {run.plan.skipReason && <p className="mb-4 text-sm">{run.plan.skipReason}</p>}
            <div className="space-y-2">
              {run.plan.tasks.map((task, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-3 p-3 bg-neutral-50 dark:bg-neutral-900 rounded"
                >
                  <Badge variant="outline">{task.agent}</Badge>
                  <div className="flex-1">
                    <p className="text-sm">{task.rationale}</p>
                    <p className="text-xs text-neutral-500 mt-1">
                      {task.files.length} files · {task.priority} priority
                    </p>
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer">Planned files</summary>
                      <ul className="mt-2 space-y-1 break-all font-mono text-xs">
                        {task.files.map((file) => (
                          <li key={file}>{file}</li>
                        ))}
                      </ul>
                    </details>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <section id="run-findings" aria-label="Run findings">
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
                    className="flex flex-col items-start gap-4 p-4 sm:flex-row border border-border dark:border-border-dark rounded-lg"
                  >
                    <SeverityChip severity={finding.severity} />
                    <div className="w-full min-w-0 flex-1">
                      <div className="flex items-start justify-between mb-2">
                        <div>
                          <p className="font-medium">{finding.message}</p>
                          <p className="break-all text-sm text-neutral-500 mt-1">
                            {finding.file}:{finding.line} • {finding.agent}
                          </p>
                        </div>
                        {finding.verified && (
                          <Badge variant="success" className="ml-2">
                            ✅ Verified
                          </Badge>
                        )}
                      </div>
                      <p className="mt-2 text-sm">
                        {finding.category} · {formatPercent(finding.confidence)} confidence
                        {finding.ruleId ? ' · ' + finding.ruleId : ''}
                        {finding.postedToGitHub ? ' · Posted to GitHub' : ''}
                        {finding.fixStatus && finding.fixStatus !== 'none'
                          ? ' · Fix ' + finding.fixStatus
                          : ''}
                      </p>
                      {finding.evidence && (
                        <pre className="text-xs bg-neutral-100 dark:bg-neutral-900 p-2 rounded mt-2 overflow-x-auto">
                          {finding.evidence}
                        </pre>
                      )}
                      {finding.suggestedFix && (
                        <details className="mt-2 text-sm">
                          <summary className="cursor-pointer">Suggested fix</summary>
                          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded bg-neutral-100 p-2 dark:bg-neutral-900">
                            {finding.suggestedFix}
                          </pre>
                        </details>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}
        {run.findings.length === 0 && (
          <Card>
            <CardTitle>Findings</CardTitle>
            <p className="mt-2 text-sm">No findings have been recorded for this run.</p>
          </Card>
        )}
      </section>
    </div>
  );
}
