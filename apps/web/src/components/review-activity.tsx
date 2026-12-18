import { useState } from 'react';
import { Activity, ArrowDownRight, Clock3, ScanLine } from 'lucide-react';
import { type AgentStep, type ReviewRunDetail } from '@/lib/api-client';
import { cn, formatDuration, formatNumber } from '@/lib/utils';
import { Badge } from './ui/badge';

const stepStates = [
  { status: 'completed', label: 'Completed' },
  { status: 'running', label: 'Running' },
  { status: 'failed', label: 'Failed' },
  { status: 'skipped', label: 'Skipped' },
] as const;

function stepCounts(steps: readonly AgentStep[]) {
  return stepStates.map(({ status, label }) => ({
    status,
    label,
    count: steps.filter((step) => step.status === status).length,
  }));
}

function StepMeter({ counts }: { counts: ReturnType<typeof stepCounts> }) {
  return (
    <span className="desk-track review-step-track" aria-hidden="true">
      {counts.map(({ status, count }) =>
        count > 0 ? <span key={status} data-step-status={status} style={{ flex: count }} /> : null,
      )}
    </span>
  );
}

const agents = [
  ['planner', 'Planner', 'Decides which files and specialists the review needs.'],
  ['security', 'Security', 'Looks for security risks in the changed code.'],
  ['performance', 'Performance', 'Checks for slow or resource-intensive changes.'],
  ['style', 'Style', 'Checks lint rules and repository conventions.'],
  ['test', 'Test', 'Records verification status when this stage runs.'],
  ['reviewer', 'Reviewer', 'Consolidates findings and maps them to pull request lines.'],
  ['fixer', 'Fixer', 'Tracks the preparation and validation of suggested patches.'],
] as const;

const actions: Record<AgentStep['actionType'], string> = {
  plan: 'Plan the review',
  tool_call: 'Run a tool',
  llm_call: 'Analyze with the model',
  verify: 'Verify a result',
  fix: 'Prepare a patch',
  aggregate: 'Consolidate results',
};

const variants = {
  running: 'warning',
  completed: 'success',
  failed: 'danger',
  skipped: 'outline',
} as const;

function StepRow({ step }: { step: AgentStep }) {
  const showDetails = step.agent !== 'test' && step.actionType !== 'verify';
  return (
    <li className="border-b border-border last:border-b-0 dark:border-border-dark">
      <details className="group py-3">
        <summary className="grid cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
          <ArrowDownRight
            size={16}
            className="text-neutral-500 group-open:rotate-45"
            aria-hidden="true"
          />
          <span className="min-w-0 break-words">
            <span className="block text-sm font-semibold">{actions[step.actionType]}</span>
            <span className="font-mono text-xs text-neutral-600 dark:text-neutral-400">
              {step.agent} · step {step.stepNumber}
              {step.toolName ? ' · ' + step.toolName : ''}
            </span>
          </span>
          <Badge variant={variants[step.status]}>{step.status}</Badge>
        </summary>
        <div className="space-y-2 pl-7 pt-3 text-sm">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-neutral-600 dark:text-neutral-400">
            <time dateTime={step.createdAt}>{new Date(step.createdAt).toLocaleString()}</time>
            {step.durationMs !== undefined && <span>{formatDuration(step.durationMs)}</span>}
            <span>{formatNumber(step.tokensUsed)} tokens</span>
          </div>
          {showDetails && step.inputSummary && (
            <p className="whitespace-pre-wrap break-words">
              <strong>Input</strong> · {step.inputSummary}
            </p>
          )}
          {showDetails && step.outputSummary && (
            <p className="whitespace-pre-wrap break-words">
              <strong>Result</strong> · {step.outputSummary}
            </p>
          )}
          {showDetails && step.error && (
            <p className="whitespace-pre-wrap break-words font-medium text-danger">{step.error}</p>
          )}
        </div>
      </details>
    </li>
  );
}

export function ReviewActivity({ run }: { run: ReviewRunDetail }) {
  const [selected, setSelected] = useState<string | null>(null);
  const live = run.status === 'queued' || run.status === 'reviewing';
  const visible = selected ? run.steps.filter((step) => step.agent === selected) : run.steps;
  const counts = stepCounts(run.steps);
  const completed = counts.find(({ status }) => status === 'completed')?.count ?? 0;
  const recordedAgents = new Set(run.steps.map((step) => step.agent)).size;
  return (
    <section
      id="activity"
      className="overflow-hidden rounded-2xl border border-border bg-white dark:border-border-dark dark:bg-neutral-900"
    >
      <header className="flex flex-wrap items-end justify-between gap-3 bg-[#173832] px-5 py-6 text-white sm:px-7">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            <Activity size={20} /> Agent activity
          </h2>
          <p className="mt-1 text-sm text-[#d2e3d8]">
            Recorded steps, tool calls, and outcomes for this review.
          </p>
        </div>
        <p className="flex items-center gap-2 text-sm text-[#d2e3d8]">
          <Clock3 size={15} /> {live ? 'Refreshes every 3 seconds' : 'Run history'}
        </p>
      </header>
      <div className="space-y-5 p-5 sm:p-7">
        <section className="review-scorecard" aria-label="Review execution scorecard">
          <div className="review-scorecard-main">
            <div>
              <h3>Recorded steps</h3>
              <p className="review-scorecard-count">
                <strong>{formatNumber(completed)}</strong>
                <span> of {formatNumber(run.steps.length)} completed</span>
              </p>
            </div>
            <p className="review-scorecard-agents">
              {recordedAgents} of {agents.length} agents recorded activity
            </p>
          </div>
          <StepMeter counts={counts} />
          <ul className="review-scorecard-legend" aria-label="Step status counts">
            {counts.map(({ status, count, label }) => (
              <li key={status}>
                <span
                  data-step-status={status}
                  className="review-scorecard-dot"
                  aria-hidden="true"
                />
                {label} <strong>{formatNumber(count)}</strong>
              </li>
            ))}
          </ul>
        </section>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {agents.map(([id, name, description]) => {
            const steps = run.steps.filter((step) => step.agent === id);
            const counts = stepCounts(steps);
            const failures = steps.filter((step) => step.status === 'failed').length;
            const state = steps.some((step) => step.status === 'running')
              ? live
                ? 'In progress'
                : 'Unfinished step'
              : failures
                ? `${failures} failed`
                : steps.some((step) => step.status === 'completed')
                  ? 'Steps completed'
                  : steps.length
                    ? 'Skipped'
                    : run.plan?.tasks.some((task) => task.agent === id) && live
                      ? 'Planned'
                      : 'No steps recorded';
            return (
              <li key={id}>
                <button
                  type="button"
                  aria-pressed={selected === id}
                  onClick={() => {
                    setSelected(selected === id ? null : id);
                  }}
                  className={cn(
                    'h-full w-full rounded-xl border p-3 text-left hover:border-[#58816e] dark:border-border-dark',
                    selected === id &&
                      'border-[#58816e] bg-[#e5efd9] text-[#173832] dark:border-[#86af99]',
                  )}
                >
                  <span className="block font-semibold">{name}</span>
                  <span className="mt-1 block text-xs leading-relaxed opacity-80">
                    {description}
                  </span>
                  <span className="mt-2 block font-mono text-xs">
                    {state} · {steps.length}
                  </span>
                  <StepMeter counts={counts} />
                  {state === 'Skipped' && (
                    <span className="mt-1 block break-words text-xs opacity-80">
                      {steps.find((step) => step.status === 'skipped')?.outputSummary}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold">
            Step timeline <span className="text-neutral-500">({visible.length})</span>
          </h3>
          {selected && (
            <button
              type="button"
              onClick={() => {
                setSelected(null);
              }}
              className="rounded px-2 py-1 text-sm underline"
            >
              Show all agents
            </button>
          )}
        </div>
        {visible.length ? (
          <ol>
            {visible.map((step) => (
              <StepRow key={step.id} step={step} />
            ))}
          </ol>
        ) : (
          <p className="flex items-center gap-2 rounded-lg border border-dashed p-4 text-sm dark:border-border-dark">
            <ScanLine size={18} />{' '}
            {live
              ? 'Waiting for recorded steps.'
              : 'There are no recorded steps for this selection.'}
          </p>
        )}
      </div>
    </section>
  );
}
