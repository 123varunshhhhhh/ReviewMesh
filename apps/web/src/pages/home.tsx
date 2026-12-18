import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, Braces, GitPullRequest, GitFork, ListChecks, ScanLine } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { useAuthStore } from '@/lib/auth-store';
import { analyticsAPI, authAPI, reposAPI, runsAPI } from '@/lib/api-client';

import { Metric, PageState, RunStatus, runStatuses } from '@/components/workspace';
import { formatNumber } from '@/lib/utils';
import { RunList } from './runs';

const stages = [
  {
    icon: GitPullRequest,
    name: 'Open a pull request',
    detail: 'GitHub sends the changes to ReviewMesh.',
  },
  {
    icon: ScanLine,
    name: 'Run specialist reviews',
    detail: 'Security, performance, and style agents examine the diff.',
  },
  {
    icon: ListChecks,
    name: 'Triage findings',
    detail: 'Inspect the evidence and suggested changes in one place.',
  },
];

function WorkspaceHome() {
  const { data: totals, error } = useQuery({
    queryKey: ['analytics'],
    queryFn: analyticsAPI.overview,
    refetchInterval: 15000,
  });
  const { data: recent, error: runError } = useQuery({
    queryKey: ['home-runs'],
    queryFn: () => runsAPI.list({ limit: 5 }),
    refetchInterval: 10000,
  });
  const { data: repos } = useQuery({ queryKey: ['repositories'], queryFn: reposAPI.list });
  const active = totals
    ? (totals.reviewsByStatus.queued ?? 0) + (totals.reviewsByStatus.reviewing ?? 0)
    : undefined;
  return (
    <div className="desk-page">
      <section className="mesh-hero">
        <div className="mesh-intro">
          <p className="mesh-kicker">
            <Braces size={16} /> ReviewMesh workspace
          </p>
          <h1>
            Pull requests
            <br />
            in focus.
          </h1>
          <p>
            Follow active reviews, understand what agents found, and open the runs that need your
            attention.
          </p>
          <Link className={buttonVariants({ className: 'mesh-cta' })} to="/runs">
            Open review runs <ArrowRight size={17} />
          </Link>
        </div>
        <section className="mesh-flow" aria-labelledby="workspace-queue">
          <h2 id="workspace-queue">Review queue</h2>
          <p className="!mt-0 !text-4xl font-semibold tracking-tight text-white">
            {active === undefined ? '�' : formatNumber(active)}
          </p>
          <p>Queued or reviewing</p>
          <div className="mt-4 grid gap-2">
            {runStatuses.map((status) => (
              <Link
                className="flex items-center justify-between gap-3 rounded-lg border border-[#71958a] px-3 py-2 hover:bg-[#ffffff15]"
                key={status}
                to={`/runs?status=${status}`}
              >
                <RunStatus status={status} />
                <span className="font-mono text-sm">
                  {totals ? formatNumber(totals.reviewsByStatus[status] ?? 0) : '�'}
                </span>
              </Link>
            ))}
          </div>
        </section>
      </section>
      {error && <PageState title="Could not load workspace totals" detail={error.message} error />}
      <section className="desk-metrics" aria-label="Workspace totals">
        <Metric
          label="Repositories"
          value={repos ? formatNumber(repos.repositories.length) : '�'}
          to="/repos"
        />
        <Metric
          label="Review runs"
          value={totals ? formatNumber(totals.totalReviews) : '�'}
          to="/runs"
        />
        <Metric
          label="Findings"
          value={totals ? formatNumber(totals.totalFindings) : '�'}
          to="/findings"
        />
        <Metric
          label="High or critical"
          value={
            totals
              ? formatNumber(totals.findingsBySeverity.critical + totals.findingsBySeverity.high)
              : '�'
          }
          to="/analytics"
          detail="Explore severity breakdown"
        />
      </section>
      <section className="desk-panel">
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2>Recent runs</h2>
          <Link className="desk-link text-sm" to="/runs">
            View run history <ArrowRight className="inline" size={16} />
          </Link>
        </header>
        {runError && (
          <p role="alert" className="desk-muted">
            Could not refresh recent runs. {runError.message}
          </p>
        )}
        {recent?.runs.length ? (
          <RunList runs={recent.runs} compact />
        ) : (
          <p className="desk-muted py-4">
            {recent
              ? 'No runs have been recorded yet.'
              : runError
                ? 'Review history is unavailable.'
                : 'Loading recent runs�'}
          </p>
        )}
      </section>
    </div>
  );
}

export function HomePage() {
  const { user } = useAuthStore();
  if (user) return <WorkspaceHome />;
  const signInUrl = authAPI.getGitHubAuthUrl();

  return (
    <div className="space-y-8">
      <section className="mesh-hero">
        <div className="mesh-intro">
          <p className="mesh-kicker">
            <Braces size={16} /> Pull request review
          </p>
          <h1>
            See what changed.
            <br />
            Know what needs a look.
          </h1>
          <p>
            ReviewMesh brings security, performance, and style findings from GitHub pull requests
            into one review workspace.
          </p>
          {signInUrl ? (
            <a className={buttonVariants({ className: 'mesh-cta' })} href={signInUrl}>
              <GitFork size={18} /> Sign in with GitHub <ArrowRight size={17} />
            </a>
          ) : (
            <p role="status">
              GitHub sign-in is unavailable. Configure the OAuth client to connect.
            </p>
          )}
        </div>
        <section className="mesh-flow" aria-labelledby="flow-heading">
          <h2 id="flow-heading">Review workflow</h2>
          <ol>
            {stages.map(({ icon: Icon, name, detail }) => (
              <li key={name}>
                <span className="mesh-node">
                  <Icon size={20} aria-hidden="true" />
                </span>
                <div>
                  <h3>{name}</h3>
                  <p>{detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </section>
    </div>
  );
}
