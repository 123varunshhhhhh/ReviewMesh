export type DiffLineType = 'add' | 'del' | 'context';

export interface DiffLine {
  type: DiffLineType;
  content: string;
  oldLineNumber: number | null;
  newLineNumber: number | null;
  /** 1-based position within the file's unified diff patch (for GitHub review comments). */
  diffPosition: number;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export type FileChangeStatus =
  'added' | 'modified' | 'removed' | 'renamed' | 'copied' | 'changed' | 'unchanged';

export interface DiffFile {
  filename: string;
  previousFilename?: string;
  status: FileChangeStatus;
  additions: number;
  deletions: number;
  patch?: string;
  hunks: DiffHunk[];
  /** Sorted list of new-file line numbers present in diff hunks (valid inline comment targets). */
  validRightLines: number[];
  /** Maps new-file line number -> 1-based GitHub diff position. */
  lineToDiffPosition: Record<number, number>;
}

export interface ParsedDiff {
  files: DiffFile[];
  totalFiles: number;
  totalAdditions: number;
  totalDeletions: number;
  totalHunks: number;
}
