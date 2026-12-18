import type { Agent, AgentContext, AgentStepEvent, Finding, DiffFile } from '@reviewmesh/shared';
import type { Logger } from '@reviewmesh/shared';

export interface ReviewerAgentOptions {
  minConfidence?: number;
  logger: Logger | undefined;
}

/**
 * ReviewerAgent: deduplicates, filters low-confidence findings, ranks by severity,
 * and maps findings to exact diff line numbers for GitHub inline comments.
 */
export class ReviewerAgent implements Agent {
  public readonly name = 'reviewer' as const;
  private readonly minConfidence: number;
  private readonly logger: Logger | undefined;

  constructor(options?: ReviewerAgentOptions) {
    this.minConfidence = options?.minConfidence ?? 0.6;
    this.logger = options?.logger;
  }

  async run(context: AgentContext): Promise<Finding[]> {
    const startedAt = Date.now();
    const step = {
      runId: context.runId,
      traceId: context.traceId,
      agent: this.name,
      stepNumber: 1,
      actionType: 'aggregate',
      tokensUsed: 0,
      inputSummary: `${context.priorFindings?.length ?? 0} candidate findings`,
    } satisfies Omit<AgentStepEvent, 'status'>;

    await context.onStep?.({ ...step, status: 'running' });
    let ranked: Finding[];
    try {
      ranked = this.aggregate(context);
    } catch (error: unknown) {
      await context.onStep?.({
        ...step,
        status: 'failed',
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }

    await context.onStep?.({
      ...step,
      status: 'completed',
      durationMs: Date.now() - startedAt,
      outputSummary: `${ranked.length} findings mapped to changed lines`,
    });
    return ranked;
  }

  private aggregate(context: AgentContext): Finding[] {
    const log = this.logger?.child({ agent: this.name, traceId: context.traceId });
    const priorFindings = context.priorFindings ?? [];
    log?.info({ totalFindings: priorFindings.length }, 'Reviewer aggregating findings');

    // 1. Filter low-confidence findings
    const confident = priorFindings.filter((f: Finding) => f.confidence >= this.minConfidence);
    const dropped = priorFindings.length - confident.length;
    if (dropped > 0) {
      log?.info(
        { dropped, threshold: this.minConfidence },
        `Dropped ${dropped} low-confidence findings`,
      );
    }

    // 2. Deduplicate by (file, line, category, message prefix)
    const unique = this.deduplicateFindings(confident);
    const dupes = confident.length - unique.length;
    if (dupes > 0) {
      log?.info({ duplicates: dupes }, `Deduplicated ${dupes} findings`);
    }

    // 3. Map to exact diff positions (GitHub requires position in the new file within the diff hunk)
    const mapped = this.mapToDiffPositions(unique, context.diffFiles);
    const unmapped = unique.length - mapped.length;
    if (unmapped > 0) {
      log?.warn(
        { unmapped },
        `${unmapped} findings could not be mapped to diff lines (may be in unchanged context)`,
      );
    }

    // 4. Rank by severity (critical > high > medium > low > info)
    const ranked = this.rankFindings(mapped);

    log?.info(
      {
        total: priorFindings.length,
        confident: confident.length,
        unique: unique.length,
        mapped: mapped.length,
        bySeverity: this.countBySeverity(ranked),
      },
      'Reviewer completed aggregation',
    );

    return ranked;
  }

  private deduplicateFindings(findings: Finding[]): Finding[] {
    const seen = new Map<string, Finding>();

    for (const finding of findings) {
      const key = this.makeDedupeKey(finding);
      const existing = seen.get(key);

      if (!existing) {
        seen.set(key, finding);
      } else {
        // Keep the one with higher confidence or verified status
        if (finding.confidence > existing.confidence || (finding.verified && !existing.verified)) {
          seen.set(key, finding);
        }
      }
    }

    return Array.from(seen.values());
  }

  private makeDedupeKey(finding: Finding): string {
    const msgPrefix = finding.message.slice(0, 50).trim();
    return `${finding.file}:${finding.line}:${finding.category}:${msgPrefix}`;
  }

  private mapToDiffPositions(findings: Finding[], diffFiles: DiffFile[]): Finding[] {
    const fileMap = new Map(diffFiles.map((f) => [f.filename, f]));
    const mapped: Finding[] = [];

    for (const finding of findings) {
      const diffFile = fileMap.get(finding.file);
      if (!diffFile) {
        // File not in diff (shouldn't happen, but log and skip)
        this.logger?.warn({ file: finding.file }, 'Finding references file not in diff; skipping');
        continue;
      }

      // Use the pre-computed lineToDiffPosition map from diff-parser
      const diffPosition = diffFile.lineToDiffPosition[finding.line];

      if (diffPosition === undefined) {
        // Line is in unchanged context or outside hunks; GitHub won't allow inline comment
        this.logger?.debug(
          { file: finding.file, line: finding.line },
          'Line not in diff hunk; dropping from inline comments',
        );
        continue;
      }

      mapped.push({ ...finding, diffPosition });
    }

    return mapped;
  }

  private rankFindings(findings: Finding[]): Finding[] {
    const severityOrder: Record<string, number> = {
      critical: 0,
      high: 1,
      medium: 2,
      low: 3,
      info: 4,
    };

    return findings.slice().sort((a, b) => {
      const severityDiff = (severityOrder[a.severity] ?? 99) - (severityOrder[b.severity] ?? 99);
      if (severityDiff !== 0) return severityDiff;

      // Within same severity, verified findings come first
      if (a.verified && !b.verified) return -1;
      if (!a.verified && b.verified) return 1;

      // Then by confidence descending
      return b.confidence - a.confidence;
    });
  }

  private countBySeverity(findings: Finding[]): Record<string, number> {
    const counts: Record<string, number> = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      info: 0,
    };
    for (const f of findings) {
      counts[f.severity] = (counts[f.severity] ?? 0) + 1;
    }
    return counts;
  }
}
