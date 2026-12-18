import type { DiffFile } from '@reviewmesh/shared';

export interface ReviewSource {
  file: string;
  content: string;
  fromDiff?: boolean;
}

export function isJavaScriptFamily(file: string): boolean {
  return /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(file);
}

export function supportsSpecialistSource(file: string): boolean {
  return isJavaScriptFamily(file) || /\.py$/i.test(file);
}

export function reviewSourceFromDiff(diff: DiffFile | undefined): ReviewSource | undefined {
  if (!diff) return undefined;
  const numbered = diff.hunks.flatMap((hunk) =>
    hunk.lines.flatMap((line) =>
      line.newLineNumber === null ? [] : [`${line.newLineNumber}: ${line.content}`],
    ),
  );
  return numbered.length
    ? { file: diff.filename, content: numbered.join('\n'), fromDiff: true }
    : undefined;
}

export function formatReviewSource(source: ReviewSource, maxLines: number): string {
  const lines = source.content.replace(/\r\n/g, '\n').split('\n').slice(0, maxLines);
  return (source.fromDiff ? lines : lines.map((line, index) => `${index + 1}: ${line}`)).join('\n');
}
