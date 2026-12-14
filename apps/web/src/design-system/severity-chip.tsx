import { cn } from '@/lib/utils';
import type { Severity } from '@reviewmesh/shared';

interface SeverityChipProps {
  severity: Severity;
  className?: string;
}

const severityConfig: Record<
  Severity,
  { label: string; className: string; emoji: string }
> = {
  critical: {
    label: 'Critical',
    className: 'bg-danger/10 text-danger border-danger/20',
    emoji: '🔴',
  },
  high: {
    label: 'High',
    className: 'bg-orange-500/10 text-orange-600 border-orange-500/20',
    emoji: '🟠',
  },
  medium: {
    label: 'Medium',
    className: 'bg-warning/10 text-yellow-700 border-warning/20',
    emoji: '🟡',
  },
  low: {
    label: 'Low',
    className: 'bg-blue-500/10 text-blue-600 border-blue-500/20',
    emoji: '🔵',
  },
  info: {
    label: 'Info',
    className: 'bg-neutral-100 text-neutral-600 border-neutral-200',
    emoji: 'ℹ️',
  },
};

export function SeverityChip({ severity, className }: SeverityChipProps) {
  const config = severityConfig[severity];

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border',
        config.className,
        className,
      )}
    >
      <span>{config.emoji}</span>
      <span>{config.label}</span>
    </span>
  );
}
