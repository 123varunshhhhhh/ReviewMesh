import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Octokit } from '@octokit/rest';
import type { DiffFile } from '@reviewmesh/shared';

function resolveSafeTarget(rootDir: string, relativePath: string): string | undefined {
  const normalized = path.normalize(relativePath).replace(/^([/\\])+/, '');
  const resolved = path.resolve(rootDir, normalized);
  if (resolved !== rootDir && !resolved.startsWith(`${rootDir}${path.sep}`)) {
    return undefined;
  }
  return resolved;
}

async function fetchFileAtRef(
  octokit: Octokit,
  owner: string,
  repo: string,
  filePath: string,
  ref: string,
): Promise<string | undefined> {
  try {
    const response = await octokit.rest.repos.getContent({
      owner,
      repo,
      path: filePath,
      ref,
    });
    if (!Array.isArray(response.data) && 'content' in response.data && response.data.content) {
      return Buffer.from(response.data.content, 'base64').toString('utf8');
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export interface WorkspaceSnapshot {
  workspacePath: string;
  cleanup: () => Promise<void>;
}

/**
 * Materializes changed PR files into an isolated temporary workspace directory so
 * static analyzers (Semgrep, ESLint, ts-morph) can inspect full file context safely.
 */
export async function createPrWorkspaceSnapshot(params: {
  octokit: Octokit;
  owner: string;
  repo: string;
  headSha: string;
  runId: string;
  diffFiles: readonly DiffFile[];
  maxFiles?: number;
}): Promise<WorkspaceSnapshot> {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), `reviewmesh-${params.runId}-`));
  const maxFiles = params.maxFiles ?? 25;

  try {
    const candidates = params.diffFiles.filter((f) => f.status !== 'removed').slice(0, maxFiles);

    await Promise.all(
      candidates.map(async (file) => {
        const targetPath = resolveSafeTarget(workspacePath, file.filename);
        if (!targetPath) return;

        const content = await fetchFileAtRef(
          params.octokit,
          params.owner,
          params.repo,
          file.filename,
          params.headSha,
        );
        if (content === undefined) return;

        await fs.mkdir(path.dirname(targetPath), { recursive: true });
        await fs.writeFile(targetPath, content, 'utf8');
      }),
    );
  } catch (err) {
    await fs.rm(workspacePath, { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }

  return {
    workspacePath,
    cleanup: async () => {
      await fs.rm(workspacePath, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}
