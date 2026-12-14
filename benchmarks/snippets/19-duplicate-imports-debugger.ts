import path from 'node:path';
import { join } from 'node:path';

export function buildArtifactPath(baseDir: string, fileName: string): string {
  debugger;
  return path.resolve(join(baseDir, fileName));
}
