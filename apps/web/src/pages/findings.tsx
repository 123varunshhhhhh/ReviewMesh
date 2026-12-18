import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, FileSearch } from 'lucide-react';
import type { CSSProperties } from 'react';
import {
  Filter,
  PageControls,
  PageHeading,
  PageState,
  readPage,
  severities,
  severityColors,
} from '@/components/workspace';
import { SeverityChip } from '@/design-system/severity-chip';
import { findingsAPI, reposAPI } from '@/lib/api-client';
import { formatDate, formatNumber, formatPercent } from '@/lib/utils';

const agents = ['planner', 'security', 'performance', 'style', 'test', 'reviewer', 'fixer'];
const all = { value: '', label: 'All' };

export function FindingsPage() {
  const [params, setParams] = useSearchParams();
  const repoId = params.get('repoId') ?? '';
  const severity = severities.find((value) => value === params.get('severity'));
  const agent = agents.find((value) => value === params.get('agent'));
  const verified = params.get('verified');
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
  const { data, isPending, error, isPlaceholderData } = useQuery({
    queryKey: ['findings', repoId, severity, agent, verified, page],
    queryFn: () =>
      findingsAPI.list({
        ...(repoId ? { repoId } : {}),
        ...(severity ? { severity } : {}),
        ...(agent ? { agent } : {}),
        ...(verified === 'true' || verified === 'false' ? { verified: verified === 'true' } : {}),
        limit: size,
        offset: (page - 1) * size,
      }),
    placeholderData: keepPreviousData,
  });
  const repositories = repoData?.repositories ?? [];
  const filtered = Boolean(repoId || severity || agent || verified);
  return (
    <div className="desk-page">
      <PageHeading
        icon={FileSearch}
        title="Findings"
        subtitle="Triage review findings with source locations, confidence, and the original run."
      >
        <Link to="/analytics" className="desk-action">
          View analytics <ArrowUpRight size={16} />
        </Link>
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
          label="Severity"
          value={severity ?? ''}
          update={(value) => {
            update('severity', value);
          }}
          options={[
            all,
            ...severities.map((value) => ({
              value,
              label: value.charAt(0).toUpperCase() + value.slice(1),
            })),
          ]}
        />
        <Filter
          label="Agent"
          value={agent ?? ''}
          update={(value) => {
            update('agent', value);
          }}
          options={[
            all,
            ...agents.map((value) => ({
              value,
              label: value.charAt(0).toUpperCase() + value.slice(1),
            })),
          ]}
        />
        <Filter
          label="Verification"
          value={verified ?? ''}
          update={(value) => {
            update('verified', value);
          }}
          options={[
            all,
            { value: 'true', label: 'Verified' },
            { value: 'false', label: 'Unverified' },
          ]}
        />
        <button
          className="desk-action"
          type="button"
          disabled={!filtered}
          onClick={() => {
            setParams({});
          }}
        >
          Clear filters
        </button>
      </div>
      {error && <PageState title="Could not load findings" detail={error.message} error />}
      {isPending && <PageState title="Loading findings…" />}
      {data && (
        <section aria-busy={isPlaceholderData} className="grid gap-3">
          <h2 className="text-sm font-semibold">
            {formatNumber(data.total)} matching {data.total === 1 ? 'finding' : 'findings'}
          </h2>
          {data.findings.length === 0 && (
            <PageState
              title="No findings on this page"
              detail={
                filtered
                  ? 'Adjust the filters to see more findings.'
                  : 'Findings appear when an agent records a result.'
              }
            />
          )}
          {data.findings.map((finding) => (
            <article
              key={finding.id}
              className="desk-panel desk-finding space-y-3"
              style={{ '--desk-finding-accent': severityColors[finding.severity] } as CSSProperties}
            >
              <header className="flex flex-wrap items-center gap-2">
                <SeverityChip severity={finding.severity} />
                <span className="desk-muted text-sm capitalize">
                  {finding.agent} · {finding.category}
                </span>
                <span className="desk-muted ml-auto text-sm">
                  {formatPercent(finding.confidence)} confidence
                </span>
              </header>
              <h3 className="break-words">{finding.message}</h3>
              <p className="desk-muted break-all text-xs">
                <code>
                  {finding.file}:{finding.line}
                </code>
                {finding.repository && ` · ${finding.repository.fullName}`} ·{' '}
                <time dateTime={finding.createdAt}>{formatDate(finding.createdAt)}</time>
              </p>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span>{finding.verified ? 'Verified' : 'Unverified'}</span>
                {finding.postedToGitHub && <span className="desk-muted">Posted to GitHub</span>}
                {finding.run && (
                  <Link
                    className="desk-link ml-auto inline-flex items-center gap-1"
                    to={`/runs/${finding.run.id}`}
                  >
                    View PR #{finding.run.prNumber} run <ArrowUpRight size={15} />
                  </Link>
                )}
              </div>
              {(finding.evidence || finding.suggestedFix || finding.ruleId) && (
                <details className="border-t border-[var(--desk-line)] pt-3">
                  <summary>Finding details</summary>
                  {finding.ruleId && (
                    <p className="desk-muted mt-3 text-xs">
                      Rule <code>{finding.ruleId}</code>
                    </p>
                  )}
                  {finding.evidence && <pre className="text-xs">{finding.evidence}</pre>}
                  {finding.suggestedFix && (
                    <>
                      <h4 className="mt-3 text-sm font-semibold">Suggested fix</h4>
                      <pre className="text-xs">{finding.suggestedFix}</pre>
                    </>
                  )}
                </details>
              )}
            </article>
          ))}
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
        </section>
      )}
    </div>
  );
}
