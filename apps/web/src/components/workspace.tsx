import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ReviewRun } from '@/lib/api-client';

export const severities = ['critical', 'high', 'medium', 'low', 'info'] as const;
export const runStatuses = ['queued', 'reviewing', 'completed', 'partial', 'failed'] as const;
export const severityColors = {
  critical: '#a92e61',
  high: '#d55448',
  medium: '#d68d24',
  low: '#337e76',
  info: '#76859d',
};

export function PageHeading({
  title,
  subtitle,
  icon: Icon,
  children,
}: {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  children?: ReactNode;
}) {
  return (
    <header className="desk-heading">
      <div>
        <span className="desk-emblem">
          <Icon size={21} aria-hidden="true" />
        </span>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {children}
    </header>
  );
}

export function Metric({
  label,
  value,
  detail,
  to,
}: {
  label: string;
  value: ReactNode;
  detail?: string;
  to?: string;
}) {
  const content = (
    <>
      <span className="desk-metric-label">{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </>
  );
  return to ? (
    <Link className="desk-metric" to={to}>
      {content}
      <ArrowUpRight className="desk-metric-arrow" size={17} />
    </Link>
  ) : (
    <div className="desk-metric">{content}</div>
  );
}

export function RunStatus({ status }: { status: ReviewRun['status'] }) {
  return (
    <span className="desk-status" data-status={status}>
      {status}
    </span>
  );
}

export function PageControls({
  page,
  size,
  total,
  changePage,
}: {
  page: number;
  size: number;
  total: number;
  changePage: (page: number) => void;
}) {
  if (page === 1 && total <= size) return null;
  return (
    <nav aria-label="Result pages" className="desk-pagination">
      <button
        className="desk-action"
        type="button"
        disabled={page === 1}
        onClick={() => {
          changePage(page - 1);
        }}
      >
        Previous
      </button>
      <span>
        {page > Math.ceil(total / size)
          ? 'No results on this page'
          : `${(page - 1) * size + 1}–${Math.min(page * size, total)} of ${total}`}
      </span>
      <button
        className="desk-action"
        type="button"
        disabled={page * size >= total}
        onClick={() => {
          changePage(page + 1);
        }}
      >
        Next
      </button>
    </nav>
  );
}

export function Filter({
  label,
  value,
  update,
  options,
}: {
  label: string;
  value: string;
  update: (value: string) => void;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <label className="desk-field">
      <span>{label}</span>
      <select
        value={value}
        onChange={(event) => {
          update(event.target.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function PageState({
  title,
  detail,
  error = false,
  children,
}: {
  title: string;
  detail?: string;
  error?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn('desk-panel desk-state', error && 'desk-error')}
      role={error ? 'alert' : 'status'}
    >
      <h2>{title}</h2>
      {detail && <p>{detail}</p>}
      {children}
    </div>
  );
}

export function readPage(value: string | null) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1;
}
