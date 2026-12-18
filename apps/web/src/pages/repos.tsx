import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight, GitBranch, GitFork, Plus } from 'lucide-react';
import {
  Metric,
  PageHeading,
  PageState,
  RunStatus,
  runStatuses,
  severities,
  severityColors,
} from '@/components/workspace';
import { reposAPI } from '@/lib/api-client';
import { formatDate, formatDuration, formatNumber } from '@/lib/utils';

export function ReposPage() {
  const [search, setSearch] = useState('');
  const { data, isPending, error } = useQuery({
    queryKey: ['repositories'],
    queryFn: reposAPI.list,
    refetchInterval: 10000,
  });
  const repositories = data?.repositories ?? [];
  const visible = repositories.filter((repo) =>
    repo.fullName.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const slug = import.meta.env.VITE_GITHUB_APP_SLUG ?? 'reviewmesh-dev-varun';
  const installUrl = `https://github.com/apps/${slug}/installations/new`;
  return (
    <div className="desk-page">
      <PageHeading
        icon={GitFork}
        title="Repositories"
        subtitle="See review coverage and activity across your connected GitHub repositories."
      >
        <a className="desk-action" href={installUrl} target="_blank" rel="noreferrer">
          <Plus size={17} /> Add repository
        </a>
      </PageHeading>
      {error && <PageState title="Could not load repositories" detail={error.message} error />}
      {isPending && <PageState title="Loading repositories…" />}
      {data && (
        <>
          <div className="desk-metrics">
            <Metric label="Connected repositories" value={formatNumber(repositories.length)} />
            <Metric
              label="Review runs"
              value={formatNumber(
                repositories.reduce((sum, repo) => sum + (repo.stats?.totalRuns ?? 0), 0),
              )}
              to="/runs"
            />
            <Metric
              label="Recorded findings"
              value={formatNumber(
                repositories.reduce((sum, repo) => sum + (repo.stats?.totalFindings ?? 0), 0),
              )}
              to="/findings"
            />
            <Metric
              label="With review history"
              value={formatNumber(repositories.filter((repo) => repo.stats?.lastRunAt).length)}
            />
          </div>
          <div className="desk-filters">
            <label className="desk-field">
              <span>Search repositories</span>
              <input
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                }}
                placeholder="Owner or repository name"
              />
            </label>
          </div>
          {visible.length === 0 && (
            <PageState
              title={
                repositories.length ? 'No matching repositories' : 'Connect your first repository'
              }
              detail={
                repositories.length
                  ? 'Try a different name.'
                  : 'Install the ReviewMesh GitHub App on a repository to start collecting reviews.'
              }
            />
          )}
          <div className="desk-grid">
            {visible.map((repo) => {
              const stats = repo.stats;
              const status = runStatuses.find((value) => value === stats?.lastRunStatus);
              return (
                <article className="desk-panel space-y-4" key={repo.id}>
                  <header className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="break-words">{repo.name}</h2>
                      <p className="desk-muted break-all text-sm">{repo.fullName}</p>
                    </div>
                    {status && <RunStatus status={status} />}
                  </header>
                  <div className="desk-muted flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <span className="flex items-center gap-1">
                      <GitBranch size={15} /> {repo.defaultBranch}
                    </span>
                    <span>
                      {stats?.lastRunAt
                        ? `Last run ${formatDate(stats.lastRunAt)}`
                        : 'No review history'}
                    </span>
                  </div>
                  <dl className="grid grid-cols-3 gap-2 rounded-xl bg-[var(--desk-mid)] p-3 text-sm">
                    <div>
                      <dt className="desk-muted">Runs</dt>
                      <dd className="font-semibold">{formatNumber(stats?.totalRuns ?? 0)}</dd>
                    </div>
                    <div>
                      <dt className="desk-muted">Findings</dt>
                      <dd className="font-semibold">{formatNumber(stats?.totalFindings ?? 0)}</dd>
                    </div>
                    <div>
                      <dt className="desk-muted">Avg. duration</dt>
                      <dd className="font-semibold">
                        {stats?.avgDurationMs ? formatDuration(stats.avgDurationMs) : '—'}
                      </dd>
                    </div>
                  </dl>
                  {stats && stats.totalFindings > 0 && (
                    <div className="desk-track" aria-label="Severity distribution">
                      {severities
                        .filter((severity) => stats.findingCounts[severity] > 0)
                        .map((severity) => (
                          <span
                            key={severity}
                            title={`${severity}: ${stats.findingCounts[severity]}`}
                            style={{
                              flex: stats.findingCounts[severity],
                              backgroundColor: severityColors[severity],
                            }}
                          />
                        ))}
                    </div>
                  )}
                  <div>
                    <h3>Configured agents</h3>
                    <p className="desk-muted mt-1 text-sm capitalize">
                      {repo.settings.enabledAgents.join(' · ') || 'None configured'}
                    </p>
                  </div>
                  <footer className="flex flex-wrap gap-2">
                    <Link to={`/runs?repoId=${repo.id}`} className="desk-action">
                      View runs <ArrowUpRight size={15} />
                    </Link>
                    <Link to={`/findings?repoId=${repo.id}`} className="desk-action">
                      View findings <ArrowUpRight size={15} />
                    </Link>
                  </footer>
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
