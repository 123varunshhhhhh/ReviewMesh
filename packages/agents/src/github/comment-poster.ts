import type { Octokit } from '@octokit/rest';
import type { Finding, GitHubReviewComment } from '@reviewmesh/shared';
import type { Logger } from '@reviewmesh/shared';

export interface CommentPosterConfig {
  octokit: Octokit;
  owner: string;
  repo: string;
  pullNumber: number;
  commitSha: string;
  logger?: Logger;
}

export interface PostReviewResult {
  reviewId: number;
  reviewUrl: string;
  event: 'COMMENT' | 'REQUEST_CHANGES';
  body: string;
  comments: GitHubReviewComment[];
  postedAt: Date;
  checkRunId: number | undefined;
}

/**
 * CommentPoster: posts a single GitHub PR Review with inline comments + summary + Check Run status.
 */
export class CommentPoster {
  private readonly octokit: Octokit;
  private readonly owner: string;
  private readonly repo: string;
  private readonly pullNumber: number;
  private readonly commitSha: string;
  private readonly logger: Logger | undefined;

  constructor(config: CommentPosterConfig) {
    this.octokit = config.octokit;
    this.owner = config.owner;
    this.repo = config.repo;
    this.pullNumber = config.pullNumber;
    this.commitSha = config.commitSha;
    this.logger = config.logger;
  }

  async postReview(findings: Finding[]): Promise<PostReviewResult> {
    const log = this.logger?.child({ owner: this.owner, repo: this.repo, pr: this.pullNumber });

    const comments = this.buildInlineComments(findings);

    const summary = this.buildSummary(findings);
    const event = findings.some((finding) => finding.severity === 'critical')
      ? 'REQUEST_CHANGES'
      : 'COMMENT';

    log?.info(
      { findings: findings.length, comments: comments.length },
      'Posting PR review with inline comments and summary',
    );

    // Post PR Review (inline comments + summary body)
    const reviewResponse = await this.octokit.pulls.createReview({
      owner: this.owner,
      repo: this.repo,
      pull_number: this.pullNumber,
      commit_id: this.commitSha,
      event,
      body: summary,
      comments: comments.map(({ path, position, body }) => ({ path, position, body })),
    });
    const postedAt = reviewResponse.data.submitted_at
      ? new Date(reviewResponse.data.submitted_at)
      : new Date();

    log?.info({ reviewId: reviewResponse.data.id }, 'PR review posted');

    // Post Check Run status
    let checkRunId: number | undefined;
    try {
      checkRunId = await this.postCheckRun(findings, reviewResponse.data.html_url);
      log?.info({ checkRunId }, 'Check run posted');
    } catch (err: unknown) {
      const status = err && typeof err === 'object' && 'status' in err ? err.status : undefined;
      const message =
        status === 403
          ? 'GitHub denied check creation. Grant Checks: Read and write and approve it on the installation.'
          : 'Failed to post check run';
      log?.warn({ err }, message);
    }

    return {
      reviewId: reviewResponse.data.id,
      reviewUrl: reviewResponse.data.html_url,
      event,
      body: summary,
      comments,
      postedAt,
      checkRunId,
    };
  }

  async postCheckRun(findings: Finding[], reviewUrl?: string): Promise<number> {
    const response = await this.octokit.checks.create({
      owner: this.owner,
      repo: this.repo,
      name: 'ReviewMesh',
      head_sha: this.commitSha,
      status: 'completed',
      conclusion: this.determineCheckConclusion(findings),
      completed_at: new Date().toISOString(),
      ...(reviewUrl ? { details_url: reviewUrl } : {}),
      output: {
        title: this.buildCheckTitle(findings),
        summary: this.buildCheckSummary(findings),
        text: this.buildCheckDetails(findings),
      },
    });
    return response.data.id;
  }

  buildInlineComments(findings: readonly Finding[]): GitHubReviewComment[] {
    const locations = new Map<string, { comment: GitHubReviewComment; bodies: Set<string> }>();
    for (const finding of findings) {
      if (finding.diffPosition === undefined) continue;
      const comment = this.buildComment(finding);
      const key = JSON.stringify([comment.path, comment.position]);
      const existing = locations.get(key);
      if (existing) {
        existing.bodies.add(comment.body.trim());
      } else {
        locations.set(key, { comment, bodies: new Set([comment.body.trim()]) });
      }
    }
    return Array.from(locations.values(), ({ comment, bodies }) =>
      bodies.size === 1 ? comment : { ...comment, body: Array.from(bodies).join('\n\n---\n\n') },
    );
  }

  private buildComment(finding: Finding): GitHubReviewComment {
    const severityEmoji = this.getSeverityEmoji(finding.severity);
    const verifiedBadge = finding.verified
      ? ' **✅ Verified by exploit test**'
      : finding.suggestedFix
        ? ' 💡 _Fix available_'
        : '';

    let body = `${severityEmoji} **${finding.category.toUpperCase()}** (confidence: ${(finding.confidence * 100).toFixed(0)}%)${verifiedBadge}\n\n`;
    body += `${finding.message}\n\n`;

    if (finding.evidence) {
      body += `**Evidence:**\n\n${finding.evidence}\n\n`;
    }

    if (finding.suggestedFix) {
      body += `**Suggested fix:**\n\`\`\`suggestion\n${finding.suggestedFix}\n\`\`\`\n`;
    }

    if (finding.diffPosition === undefined) {
      throw new Error(`Finding missing diffPosition: ${finding.file}:${finding.line}`);
    }
    return {
      path: finding.file,
      line: finding.line,
      position: finding.diffPosition,
      body,
    };
  }

  private buildSummary(findings: Finding[]): string {
    const critical = findings.filter((f) => f.severity === 'critical').length;
    const high = findings.filter((f) => f.severity === 'high').length;
    const medium = findings.filter((f) => f.severity === 'medium').length;
    const low = findings.filter((f) => f.severity === 'low').length;
    const verified = findings.filter((f) => f.verified).length;

    let summary = `## 🔍 ReviewMesh Analysis\n\n`;

    if (findings.length === 0) {
      summary += `✅ No issues found. Great work!\n`;
      return summary;
    }

    summary += `Found **${findings.length} issue${findings.length === 1 ? '' : 's'}**:\n\n`;
    if (critical > 0) summary += `- 🔴 ${critical} critical\n`;
    if (high > 0) summary += `- 🟠 ${high} high\n`;
    if (medium > 0) summary += `- 🟡 ${medium} medium\n`;
    if (low > 0) summary += `- 🔵 ${low} low\n`;

    if (verified > 0) {
      summary += `\n✅ **${verified} issue${verified === 1 ? '' : 's'} verified** by exploit tests in a sandboxed environment.\n`;
    }

    const criticalFindings = findings.filter((f) => f.severity === 'critical');
    if (criticalFindings.length > 0) {
      summary += `\n### 🚨 Critical Issues\n\n`;
      for (const f of criticalFindings.slice(0, 3)) {
        summary += `- **${f.file}:${f.line}** — ${f.message.split('\n')[0]}\n`;
      }
      if (criticalFindings.length > 3) {
        summary += `- _...and ${criticalFindings.length - 3} more critical issues_\n`;
      }
    }

    summary += `\n---\n_Reviewed by [ReviewMesh](https://github.com/123varunshhhhhh/ReviewMesh) multi-agent system_\n`;

    return summary;
  }

  private buildCheckTitle(findings: Finding[]): string {
    const critical = findings.filter((f) => f.severity === 'critical').length;
    if (critical > 0) {
      return `❌ ${critical} critical issue${critical === 1 ? '' : 's'} found`;
    }
    if (findings.length > 0) {
      return `⚠️ ${findings.length} issue${findings.length === 1 ? '' : 's'} found`;
    }
    return '✅ No issues found';
  }

  private buildCheckSummary(findings: Finding[]): string {
    const verified = findings.filter((f) => f.verified).length;
    const summary = `Reviewed ${findings.length} finding${findings.length === 1 ? '' : 's'}.`;
    if (verified > 0) {
      return `${summary} ${verified} verified by exploit tests.`;
    }
    return summary;
  }

  private buildCheckDetails(findings: Finding[]): string {
    const bySeverity = {
      critical: findings.filter((f) => f.severity === 'critical'),
      high: findings.filter((f) => f.severity === 'high'),
      medium: findings.filter((f) => f.severity === 'medium'),
      low: findings.filter((f) => f.severity === 'low'),
    };

    let details = '';
    for (const [sev, items] of Object.entries(bySeverity)) {
      if (items.length === 0) continue;
      details += `### ${sev.toUpperCase()} (${items.length})\n\n`;
      for (const f of items.slice(0, 5)) {
        details += `- **${f.file}:${f.line}** — ${f.message.split('\n')[0]}${f.verified ? ' ✅ verified' : ''}\n`;
      }
      if (items.length > 5) {
        details += `- _...and ${items.length - 5} more ${sev} issues_\n`;
      }
      details += '\n';
    }

    return details || 'No detailed issues to report.';
  }

  private determineCheckConclusion(findings: Finding[]): 'success' | 'neutral' | 'failure' {
    const critical = findings.filter((f) => f.severity === 'critical').length;
    if (critical > 0) return 'failure';
    if (findings.length > 0) return 'neutral';
    return 'success';
  }

  private getSeverityEmoji(severity: string): string {
    switch (severity) {
      case 'critical':
        return '🔴';
      case 'high':
        return '🟠';
      case 'medium':
        return '🟡';
      case 'low':
        return '🔵';
      default:
        return 'ℹ️';
    }
  }
}
