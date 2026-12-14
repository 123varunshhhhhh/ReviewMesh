import type { DiffFile, DiffHunk } from '@reviewmesh/shared';

export interface DiffChunkItem {
  filename: string;
  status: DiffFile['status'];
  additions: number;
  deletions: number;
  partIndex: number;
  totalParts: number;
  hunksText: string;
  lineCount: number;
}

export interface DiffChunk {
  chunkIndex: number;
  items: DiffChunkItem[];
  charCount: number;
  estimatedTokens: number;
}

export interface DiffChunkingResult {
  chunks: DiffChunk[];
  skippedFiles: Array<{ filename: string; reason: string }>;
  totalReviewableFiles: number;
}

export interface DiffChunkerOptions {
  maxCharsPerChunk?: number;
  maxFilesPerChunk?: number;
}

const IGNORED_PATH_PATTERNS = [
  /(?:^|\/)pnpm-lock\.yaml$/,
  /(?:^|\/)package-lock\.json$/,
  /(?:^|\/)yarn\.lock$/,
  /(?:^|\/)Cargo\.lock$/,
  /\.min\.(?:js|css)$/,
  /(?:^|\/)dist\//,
  /(?:^|\/)build\//,
  /(?:^|\/)coverage\//,
];

export function shouldSkipDiffFile(file: DiffFile): string | undefined {
  for (const pattern of IGNORED_PATH_PATTERNS) {
    if (pattern.test(file.filename)) {
      return 'generated_or_lockfile';
    }
  }
  if (file.status === 'removed' && file.hunks.length === 0) {
    return 'deleted_without_patch';
  }
  if (file.hunks.length === 0 && !file.patch) {
    return 'binary_or_patch_truncated';
  }
  return undefined;
}

function formatHunk(hunk: DiffHunk): string {
  const body = hunk.lines
    .map((line) => {
      const prefix = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
      const lineTag =
        line.newLineNumber !== null ? `L${line.newLineNumber}` : `oldL${line.oldLineNumber ?? '?'}`;
      return `${lineTag} ${prefix}${line.content}`;
    })
    .join('\n');
  return `${hunk.header}\n${body}`;
}

export function chunkPullRequestDiff(
  diffFiles: readonly DiffFile[],
  options?: DiffChunkerOptions,
): DiffChunkingResult {
  const maxCharsPerChunk = options?.maxCharsPerChunk ?? 12_000;
  const maxFilesPerChunk = options?.maxFilesPerChunk ?? 8;

  const skippedFiles: Array<{ filename: string; reason: string }> = [];
  const items: DiffChunkItem[] = [];

  for (const file of diffFiles) {
    const skipReason = shouldSkipDiffFile(file);
    if (skipReason) {
      skippedFiles.push({ filename: file.filename, reason: skipReason });
      continue;
    }

    const formattedHunks = file.hunks.map(formatHunk);
    if (formattedHunks.length === 0) {
      items.push({
        filename: file.filename,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
        partIndex: 1,
        totalParts: 1,
        hunksText: '',
        lineCount: 0,
      });
      continue;
    }

    // Group hunks within maxCharsPerChunk so oversized single files split cleanly across chunks
    const hunkGroups: string[] = [];
    let currentGroup = '';
    for (const hunkText of formattedHunks) {
      const candidate = currentGroup ? `${currentGroup}\n${hunkText}` : hunkText;
      if (currentGroup && candidate.length > maxCharsPerChunk) {
        hunkGroups.push(currentGroup);
        currentGroup = hunkText.slice(0, maxCharsPerChunk);
      } else if (!currentGroup && hunkText.length > maxCharsPerChunk) {
        hunkGroups.push(hunkText.slice(0, maxCharsPerChunk));
        currentGroup = '';
      } else {
        currentGroup = candidate;
      }
    }
    if (currentGroup) {
      hunkGroups.push(currentGroup);
    }

    const totalParts = hunkGroups.length;
    hunkGroups.forEach((groupText, idx) => {
      items.push({
        filename: file.filename,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
        partIndex: idx + 1,
        totalParts,
        hunksText: groupText,
        lineCount: groupText.split('\n').length,
      });
    });
  }

  const chunks: DiffChunk[] = [];
  let currentItems: DiffChunkItem[] = [];
  let currentChars = 0;

  for (const item of items) {
    const itemChars = item.filename.length + item.hunksText.length + 64;
    const exceedsChars = currentItems.length > 0 && currentChars + itemChars > maxCharsPerChunk;
    const exceedsFiles = currentItems.length >= maxFilesPerChunk;

    if (exceedsChars || exceedsFiles) {
      chunks.push({
        chunkIndex: chunks.length + 1,
        items: currentItems,
        charCount: currentChars,
        estimatedTokens: Math.ceil(currentChars / 4),
      });
      currentItems = [];
      currentChars = 0;
    }

    currentItems.push(item);
    currentChars += itemChars;
  }

  if (currentItems.length > 0) {
    chunks.push({
      chunkIndex: chunks.length + 1,
      items: currentItems,
      charCount: currentChars,
      estimatedTokens: Math.ceil(currentChars / 4),
    });
  }

  return {
    chunks,
    skippedFiles,
    totalReviewableFiles: diffFiles.length - skippedFiles.length,
  };
}
