import type { Octokit } from '@octokit/rest';
import type { Finding } from '@reviewmesh/shared';
import { describe, expect, it, vi } from 'vitest';
import { CommentPoster } from '../src/github/comment-poster.js';

const performance: Finding = {
  agent: 'performance',
  category: 'performance',
  file: 'app/services/task_service.py',
  line: 33,
  diffPosition: 7,
  message: 'Repeated scans and sorting inside the loop.',
  severity: 'high',
  evidence: 'x = [item["id"] for item in matches]',
  confidence: 0.96,
};
const style: Finding = {
  ...performance,
  agent: 'style',
  category: 'style',
  severity: 'medium',
  message: 'Name the collection and simplify the filtering loop.',
};
const nPlusOne: Finding = {
  ...performance,
  line: 39,
  diffPosition: 13,
  message: 'The list comprehension fetches each task again.',
};

function fixture() {
  const createReview = vi.fn(() =>
    Promise.resolve({
      data: { id: 7, html_url: 'https://github.com/octocat/demo/pull/1#pullrequestreview-7' },
    }),
  );
  const createCheck = vi.fn(() => Promise.resolve({ data: { id: 8 } }));
  const poster = new CommentPoster({
    owner: 'octocat',
    repo: 'demo',
    pullNumber: 1,
    commitSha: 'abcdef',
    octokit: { pulls: { createReview }, checks: { create: createCheck } } as unknown as Octokit,
  });
  return { poster, createReview, createCheck };
}

describe('GitHub publication', () => {
  it('publishes one inline comment per diff anchor and preserves distinct guidance', async () => {
    const { poster, createReview, createCheck } = fixture();
    const result = await poster.postReview([performance, style, nPlusOne, performance]);
    expect(result.comments).toHaveLength(2);
    expect(result.comments[0]?.body).toContain(performance.message);
    expect(result.comments[0]?.body).toContain(style.message);
    expect(result.comments[0]?.body.split(performance.message)).toHaveLength(2);
    expect(result.comments[1]?.body).toContain(nPlusOne.message);
    expect(createReview).toHaveBeenCalledTimes(1);
    expect(createCheck).toHaveBeenCalledWith(
      expect.objectContaining({
        head_sha: 'abcdef',
        details_url: result.reviewUrl,
        status: 'completed',
      }),
    );
  });

  it('can write a missing check without creating a second PR review', async () => {
    const { poster, createReview, createCheck } = fixture();
    await expect(poster.postCheckRun([performance, nPlusOne])).resolves.toBe(8);
    expect(createReview).not.toHaveBeenCalled();
    expect(createCheck).toHaveBeenCalledTimes(1);
  });
});
