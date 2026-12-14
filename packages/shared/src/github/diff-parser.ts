import type { DiffFile, DiffHunk, DiffLine, FileChangeStatus, ParsedDiff } from '../types/diff.js';

const HUNK_HEADER_REGEX = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

export interface RawPullRequestFile {
  filename: string;
  previous_filename?: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
}

const VALID_STATUSES = new Set<FileChangeStatus>([
  'added',
  'modified',
  'removed',
  'renamed',
  'copied',
  'changed',
  'unchanged',
]);

function normalizeStatus(status: string): FileChangeStatus {
  if (VALID_STATUSES.has(status as FileChangeStatus)) {
    return status as FileChangeStatus;
  }
  return 'modified';
}

export function parseUnifiedPatch(patch: string | undefined): {
  hunks: DiffHunk[];
  validRightLines: number[];
  lineToDiffPosition: Record<number, number>;
} {
  if (!patch || patch.trim() === '') {
    return { hunks: [], validRightLines: [], lineToDiffPosition: {} };
  }

  const rawLines = patch.replace(/\r\n/g, '\n').split('\n');
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }
  const hunks: DiffHunk[] = [];
  const validRightLines: number[] = [];
  const lineToDiffPosition: Record<number, number> = {};

  let currentHunk: DiffHunk | undefined;
  let oldCursor = 0;
  let newCursor = 0;
  let diffPosition = 0;
  let seenFirstHunk = false;

  for (const rawLine of rawLines) {
    const hunkMatch = HUNK_HEADER_REGEX.exec(rawLine);
    if (hunkMatch) {
      if (seenFirstHunk) {
        diffPosition += 1;
      }
      seenFirstHunk = true;

      const oldStart = Number(hunkMatch[1]);
      const oldLines = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
      const newStart = Number(hunkMatch[3]);
      const newLines = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;

      oldCursor = oldStart;
      newCursor = newStart;
      currentHunk = {
        header: rawLine,
        oldStart,
        oldLines,
        newStart,
        newLines,
        lines: [],
      };
      hunks.push(currentHunk);
      continue;
    }

    if (!currentHunk) {
      continue;
    }

    diffPosition += 1;

    if (rawLine.startsWith('\\')) {
      continue;
    }

    const prefix = rawLine[0];
    const content = rawLine.slice(1);

    if (prefix === '+') {
      const lineNum = newCursor;
      newCursor += 1;
      const line: DiffLine = {
        type: 'add',
        content,
        oldLineNumber: null,
        newLineNumber: lineNum,
        diffPosition,
      };
      currentHunk.lines.push(line);
      validRightLines.push(lineNum);
      lineToDiffPosition[lineNum] = diffPosition;
    } else if (prefix === '-') {
      const lineNum = oldCursor;
      oldCursor += 1;
      const line: DiffLine = {
        type: 'del',
        content,
        oldLineNumber: lineNum,
        newLineNumber: null,
        diffPosition,
      };
      currentHunk.lines.push(line);
    } else {
      const oldNum = oldCursor;
      const newNum = newCursor;
      oldCursor += 1;
      newCursor += 1;
      const line: DiffLine = {
        type: 'context',
        content: prefix === ' ' ? content : rawLine,
        oldLineNumber: oldNum,
        newLineNumber: newNum,
        diffPosition,
      };
      currentHunk.lines.push(line);
      validRightLines.push(newNum);
      lineToDiffPosition[newNum] = diffPosition;
    }
  }

  return { hunks, validRightLines, lineToDiffPosition };
}

export function parsePullRequestFile(file: RawPullRequestFile): DiffFile {
  const parsed = parseUnifiedPatch(file.patch);
  return {
    filename: file.filename,
    ...(file.previous_filename ? { previousFilename: file.previous_filename } : {}),
    status: normalizeStatus(file.status),
    additions: file.additions,
    deletions: file.deletions,
    ...(file.patch !== undefined ? { patch: file.patch } : {}),
    hunks: parsed.hunks,
    validRightLines: parsed.validRightLines,
    lineToDiffPosition: parsed.lineToDiffPosition,
  };
}

export function parsePullRequestFiles(rawFiles: readonly RawPullRequestFile[]): ParsedDiff {
  const files = rawFiles.map(parsePullRequestFile);
  let totalAdditions = 0;
  let totalDeletions = 0;
  let totalHunks = 0;

  for (const file of files) {
    totalAdditions += file.additions;
    totalDeletions += file.deletions;
    totalHunks += file.hunks.length;
  }

  return {
    files,
    totalFiles: files.length,
    totalAdditions,
    totalDeletions,
    totalHunks,
  };
}

export function isLineInDiff(file: DiffFile, line: number): boolean {
  return file.lineToDiffPosition[line] !== undefined;
}
