import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Activity, ArrowUpRight, RefreshCw } from 'lucide-react';
import {
  Filter,
  PageControls,
  PageHeading,
  PageState,
  readPage,
  RunStatus,
  runStatuses,
} from '@/components/workspace';
import { reposAPI, runsAPI, type ReviewRun } from '@/lib/api-client';
import { formatDateTime, formatDuration, formatNumber } from '@/lib/utils';

export function RunList({ runs, compact = false }: { runs: ReviewRun[]; compact?: boolean }) {
  return (
    <ul className="desk-runs">
      {runs.map((run) => {
        const count = Object.values(run.severityCounts ?? {}).reduce(
          (sum, value) => sum + value,
          0,
        );
        return (
          <li key={run.id}>
            <Link
              to={`/runs/${run.id}`}
              className={compact ? 'desk-run desk-run-compact' : 'desk-run'}
            >
              <span className="min-w-0">
                <strong className="block break-words">
                  {run.prTitle ?? `Pull request #${run.prNumber}`}
                </strong>
                <span className="desk-muted block break-all text-xs">
                  {run.repository?.fullName ?? 'Repository unavailable'} ·{' '}
                  <code>{run.headSha.slice(0, 7)}</code>
                </span>
              </span>
              <RunStatus status={run.status} />
              {!compact && (
                <span className="text-sm">
                  <strong>{formatNumber(count)}</strong>{' '}
                  <span className="desk-muted">findings</span>
                </span>
              )}
              {!compact && (
                <span className="desk-muted text-sm">
                  {run.durationMs === undefined ? '—' : formatDuration(run.durationMs)}
                </span>
              )}
              <time className="desk-muted text-xs" dateTime={run.createdAt}>
                {formatDateTime(run.createdAt)}
              </time>
              <ArrowUpRight size={17} className="desk-link" aria-hidden="true" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function RunsPage() {
  const [params, setParams] = useSearchParams();
  const repoId = params.get('repoId') ?? '';
  const requestedStatus = params.get('status');
  const status = runStatuses.find((value) => value === requestedStatus) ?? '';
  const page = readPage(params.get('page'));
  const size = 20;
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (key !== 'page') next.delete('page');
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };
  const { data: repoData } = useQuery({ queryKey: ['repositories'], queryFn: reposAPI.list });
  const { data, isPending, isFetching, error, isPlaceholderData, refetch } = useQuery({
    queryKey: ['runs', repoId, status, page],
    queryFn: () =>
      runsAPI.list({
        ...(repoId ? { repoId } : {}),
        ...(status ? { status } : {}),
        limit: size,
        offset: (page - 1) * size,
      }),
    placeholderData: keepPreviousData,
    refetchInterval: 5000,
  });
  const repositories = repoData?.repositories ?? [];
  return (
    <div className="desk-page">
      <PageHeading
        icon={Activity}
        title="Review runs"
        subtitle="Follow each pull request from queue to agent timeline."
      >
        <button
          type="button"
          className="desk-action"
          onClick={() => {
            void refetch();
          }}
          disabled={isFetching}
        >
          <RefreshCw size={16} /> Refresh
        </button>
      </PageHeading>
      <div className="desk-filters">
        <Filter
          label="Repository"
          value={repoId}
          update={(value) => {
            update('repoId', value);
          }}
          options={[
            { value: '', label: 'All repositories' },
            ...repositories.map((repo) => ({ value: repo.id, label: repo.fullName })),
            ...(repoId && !repositories.some((repo) => repo.id === repoId)
              ? [{ value: repoId, label: 'Selected repository' }]
              : []),
          ]}
        />
        <Filter
          label="Run status"
          value={status}
          update={(value) => {
            update('status', value);
          }}
          options={[
            { value: '', label: 'All statuses' },
            ...runStatuses.map((value) => ({
              value,
              label: value.charAt(0).toUpperCase() + value.slice(1),
            })),
          ]}
        />
        <button
          type="button"
          className="desk-action"
          disabled={!repoId && !status}
          onClick={() => {
            setParams({});
          }}
        >
          Clear filters
        </button>
      </div>
      {error && <PageState title="Could not refresh review runs" detail={error.message} error />}
      {isPending && <PageState title="Loading review runs…" />}
      {data && (
        <>
          <section className="desk-panel" aria-busy={isPlaceholderData}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2>Run history</h2>
              <span className="desk-muted text-sm">
                {formatNumber(data.total)} matching {data.total === 1 ? 'run' : 'runs'}
              </span>
            </div>
            {data.runs.length > 0 ? (
              <RunList runs={data.runs} />
            ) : (
              <p className="desk-muted py-6">
                {repoId || status
                  ? 'No runs match these filters.'
                  : 'This page has no review runs.'}
              </p>
            )}
          </section>
          {!isPlaceholderData && (
            <PageControls
              page={page}
              size={size}
              total={data.total}
              changePage={(next) => {
                update('page', next.toString());
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
