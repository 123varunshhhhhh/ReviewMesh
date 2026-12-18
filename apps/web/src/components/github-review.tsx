import { ArrowUpRight, GitPullRequest, MessageSquareText } from 'lucide-react';
import type { ReviewRunDetail } from '@/lib/api-client';
import { formatDateTime, formatNumber } from '@/lib/utils';

const publicationStatus = {
  publishing: 'Sending to GitHub',
  posted: 'Published on GitHub',
  failed: 'Publication unconfirmed',
} as const;

export function GitHubReview({ run }: { run: ReviewRunDetail }) {
  const publication = run.githubPublication;
  const posted = publication?.status === 'posted';
  const comments = publication?.comments ?? [];
  const reviewUrl =
    publication?.reviewUrl ??
    (run.pullRequest && run.githubReviewId !== undefined
      ? `${run.pullRequest.url}#pullrequestreview-${run.githubReviewId}`
      : undefined);

  return (
    <section
      id="github-review"
      className="desk-panel review-publication"
      aria-labelledby="github-review-heading"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="desk-emblem">
            <GitPullRequest size={20} aria-hidden="true" />
          </span>
          <div>
            <h2 id="github-review-heading">GitHub review</h2>
            <p className="desk-muted text-sm">
              {publication
                ? publicationStatus[publication.status]
                : 'No publication receipt recorded'}
            </p>
          </div>
        </div>
        {reviewUrl ? (
          <a className="desk-action" href={reviewUrl} target="_blank" rel="noreferrer">
            Open GitHub review <ArrowUpRight size={15} />
          </a>
        ) : (
          run.pullRequest && (
            <a className="desk-action" href={run.pullRequest.url} target="_blank" rel="noreferrer">
              Open pull request <ArrowUpRight size={15} />
            </a>
          )
        )}
      </header>
      {posted && (
        <>
          <dl className="review-publication-meta">
            <div>
              <dt>Review action</dt>
              <dd>{publication.event === 'REQUEST_CHANGES' ? 'Requested changes' : 'Commented'}</dd>
            </div>
            <div>
              <dt>Inline comments</dt>
              <dd>{formatNumber(comments.length)}</dd>
            </div>
            {publication.postedAt && (
              <div>
                <dt>Published</dt>
                <dd>
                  <time dateTime={publication.postedAt}>
                    {formatDateTime(publication.postedAt)}
                  </time>
                </dd>
              </div>
            )}
            {run.githubCheckRunId !== undefined && (
              <div>
                <dt>GitHub check</dt>
                <dd>#{run.githubCheckRunId}</dd>
              </div>
            )}
          </dl>
          {publication.body && (
            <details open className="review-publication-entry">
              <summary>Review summary</summary>
              <pre>{publication.body}</pre>
            </details>
          )}
          {comments.length > 0 && (
            <ul className="grid gap-2">
              {comments.map((comment, index) => (
                <li key={index}>
                  <details className="review-publication-entry">
                    <summary>
                      <MessageSquareText size={15} aria-hidden="true" />
                      <code>
                        {comment.path}:{comment.line}
                      </code>
                    </summary>
                    <pre>{comment.body}</pre>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {publication?.status === 'failed' && (
        <p className="desk-muted text-sm">
          The worker could not confirm delivery. Check the pull request on GitHub for the latest
          review.
        </p>
      )}
      {publication?.status === 'publishing' && (
        <p className="desk-muted text-sm">
          Check GitHub for the latest review if this status persists.
        </p>
      )}
      {!publication && (
        <p className="desk-muted text-sm">
          Older runs may have comments on GitHub without a saved copy here.
        </p>
      )}
    </section>
  );
}
