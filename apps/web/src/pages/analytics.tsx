import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight, BarChart3 } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Metric,
  PageHeading,
  PageState,
  RunStatus,
  runStatuses,
  severities,
  severityColors,
} from '@/components/workspace';
import { analyticsAPI, type AnalyticsOverview } from '@/lib/api-client';
import { formatDuration, formatNumber, formatPercent } from '@/lib/utils';

const dayMs = 86_400_000;
const dayLabel = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const utcLabel = (date: string) => dayLabel.format(new Date(date));

function datesWithActivity(data: AnalyticsOverview, days: number) {
  const rows = new Map(data.timeSeriesData.map((row) => [row.date, row]));
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(today - (days - index - 1) * dayMs).toISOString().slice(0, 10);
    return rows.get(date) ?? { date, reviews: 0, findings: 0 };
  });
}

export function AnalyticsPage() {
  const [windowDays, setWindowDays] = useState(30);
  const { data, isPending, error } = useQuery({
    queryKey: ['analytics'],
    queryFn: analyticsAPI.overview,
    refetchInterval: 15000,
  });
  const timeline = data ? datesWithActivity(data, windowDays) : [];
  const activity = timeline.reduce((total, row) => total + row.reviews, 0);
  const statusEntries = runStatuses.map((status) => ({
    status,
    count: data?.reviewsByStatus[status] ?? 0,
  }));
  const agentRows = Object.entries(data?.findingsByAgent ?? {}).sort((a, b) => b[1] - a[1]);
  const mostFindings = Math.max(1, ...agentRows.map(([, count]) => count));
  return (
    <div className="desk-page">
      <PageHeading
        icon={BarChart3}
        title="Review analytics"
        subtitle="Track review throughput, agent findings, and the severity of what needs attention."
      >
        <Link to="/runs" className="desk-action">
          Explore runs <ArrowUpRight size={16} />
        </Link>
      </PageHeading>
      {error && <PageState title="Could not refresh analytics" detail={error.message} error />}
      {isPending && <PageState title="Loading analytics…" />}
      {data && (
        <>
          <section className="desk-metrics" aria-label="All-time metrics">
            <Metric label="Review runs" value={formatNumber(data.totalReviews)} to="/runs" />
            <Metric
              label="Findings"
              value={formatNumber(data.totalFindings)}
              detail={`${formatNumber(data.fixedFindings ?? 0)} marked fixed`}
              to="/findings"
            />
            <Metric
              label="Average duration"
              value={data.avgReviewDuration ? formatDuration(data.avgReviewDuration) : '—'}
              detail={`${formatNumber(data.avgTokensPerReview)} average tokens per run`}
            />
            <Metric
              label="Verified findings"
              value={
                data.totalFindings ? formatPercent(data.verifiedFindings / data.totalFindings) : '—'
              }
              detail={`${formatNumber(data.verifiedFindings)} of ${formatNumber(data.totalFindings)} findings`}
              to="/findings?verified=true"
            />
          </section>
          <section className="desk-panel">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2>Review activity</h2>
                <p className="desk-muted text-sm">
                  {formatNumber(activity)} runs created in the last {windowDays} calendar days · UTC
                </p>
              </div>
              <div className="flex gap-1" aria-label="Activity date range">
                {[7, 30].map((days) => (
                  <button
                    type="button"
                    key={days}
                    className="desk-action"
                    aria-pressed={windowDays === days}
                    style={windowDays === days ? { background: 'var(--desk-mid)' } : undefined}
                    onClick={() => {
                      setWindowDays(days);
                    }}
                  >
                    {days} days
                  </button>
                ))}
              </div>
            </div>
            {activity > 0 ? (
              <>
                <div
                  className="desk-chart"
                  role="img"
                  aria-label={`Daily review runs and findings over ${windowDays} days. Daily values are available below.`}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={timeline} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid
                        stroke="var(--desk-line)"
                        vertical={false}
                        strokeDasharray="3 5"
                      />
                      <XAxis
                        dataKey="date"
                        tickFormatter={utcLabel}
                        minTickGap={28}
                        tick={{ fill: 'var(--desk-muted)', fontSize: 11 }}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        width={30}
                        tick={{ fill: 'var(--desk-muted)', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        labelFormatter={(date: string) => utcLabel(date)}
                        contentStyle={{
                          background: 'var(--mesh-surface)',
                          borderColor: 'var(--desk-line)',
                          borderRadius: 10,
                        }}
                      />
                      <Area
                        type="linear"
                        dataKey="reviews"
                        name="Runs"
                        stroke="#318875"
                        strokeWidth={2.5}
                        fill="#4eb497"
                        fillOpacity={0.22}
                        activeDot={{ r: 5 }}
                        isAnimationActive={false}
                      />
                      <Area
                        type="linear"
                        dataKey="findings"
                        name="Findings"
                        stroke="#cf6555"
                        strokeWidth={2}
                        fill="#e77c63"
                        fillOpacity={0.16}
                        activeDot={{ r: 4 }}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                <div className="desk-muted flex gap-4 text-sm">
                  <span>
                    <span className="text-[#318875]">●</span> Runs
                  </span>
                  <span>
                    <span className="text-[#cf6555]">●</span> Findings from those runs
                  </span>
                </div>
                <details className="mt-4">
                  <summary className="desk-link cursor-pointer text-sm">View daily values</summary>
                  <table className="mt-2 w-full text-left text-sm">
                    <thead>
                      <tr>
                        <th>Date (UTC)</th>
                        <th>Runs</th>
                        <th>Findings</th>
                      </tr>
                    </thead>
                    <tbody>
                      {timeline.map((row) => (
                        <tr className="border-b border-[var(--desk-line)]" key={row.date}>
                          <td className="py-1">{utcLabel(row.date)}</td>
                          <td>{row.reviews}</td>
                          <td>{row.findings}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </>
            ) : (
              <p className="desk-muted py-10 text-center">No review runs in this period.</p>
            )}
          </section>
          <div className="desk-grid">
            <section className="desk-panel space-y-4">
              <header>
                <h2>Severity profile</h2>
                <p className="desk-muted text-sm">All recorded findings by severity</p>
              </header>
              <div className="desk-track desk-distribution" aria-hidden="true">
                {severities
                  .filter((severity) => data.findingsBySeverity[severity] > 0)
                  .map((severity) => (
                    <span
                      key={severity}
                      style={{
                        flex: data.findingsBySeverity[severity],
                        backgroundColor: severityColors[severity],
                      }}
                    />
                  ))}
              </div>
              <ul className="grid gap-2">
                {severities.map((severity) => (
                  <li key={severity}>
                    <Link
                      className="flex justify-between gap-3 rounded-md px-2 py-1 text-sm hover:bg-[var(--desk-mid)]"
                      to={`/findings?severity=${severity}`}
                    >
                      <span className="capitalize">
                        <span
                          className="mr-2 inline-block h-2 w-2 rounded-full"
                          style={{ backgroundColor: severityColors[severity] }}
                        />
                        {severity}
                      </span>
                      <span className="font-mono">
                        {formatNumber(data.findingsBySeverity[severity])}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
            <section className="desk-panel space-y-4">
              <header>
                <h2>Findings by agent</h2>
                <p className="desk-muted text-sm">Agents with recorded findings</p>
              </header>
              {agentRows.length ? (
                <ol className="space-y-3">
                  {agentRows.map(([agent, count]) => (
                    <li key={agent}>
                      <Link
                        to={`/findings?agent=${encodeURIComponent(agent)}`}
                        className="block rounded-md px-2 py-1 hover:bg-[var(--desk-mid)]"
                      >
                        <span className="mb-1 flex justify-between text-sm capitalize">
                          {agent}
                          <strong>{formatNumber(count)}</strong>
                        </span>
                        <span className="desk-track" aria-hidden="true">
                          <span
                            style={{
                              width: `${(100 * count) / mostFindings}%`,
                              backgroundColor: '#4eb497',
                            }}
                          />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="desk-muted text-sm">No agent findings have been recorded.</p>
              )}
            </section>
          </div>
          <section className="desk-panel">
            <h2>Run outcomes</h2>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {statusEntries.map(({ status, count }) => (
                <Link
                  key={status}
                  to={`/runs?status=${status}`}
                  className="grid gap-2 rounded-lg border border-[var(--desk-line)] p-3 hover:bg-[var(--desk-mid)]"
                >
                  <RunStatus status={status} />
                  <strong className="font-mono text-lg">{formatNumber(count)}</strong>
                </Link>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
