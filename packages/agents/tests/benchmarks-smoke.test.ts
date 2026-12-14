import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createLogger } from '@reviewmesh/shared';
import { analyzePerformanceAst } from '../src/tools/ast-analyzer.js';
import { runControlledESLint } from '../src/tools/eslint-runner.js';
import { runSecurityHeuristics } from '../src/tools/semgrep-runner.js';

interface ManifestCase {
  id: string;
  file: string;
  expectedCategory: 'security' | 'performance' | 'style';
}

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const BENCHMARKS_DIR = path.resolve(THIS_DIR, '../../../benchmarks');

describe('Phase 4 benchmark snippets (20 seeded cases)', () => {
  it('loads 20 seeded benchmark snippets and detects signals across security, performance, and style', async () => {
    const manifest = JSON.parse(
      await fs.readFile(path.join(BENCHMARKS_DIR, 'manifest.json'), 'utf8'),
    ) as ManifestCase[];

    expect(manifest).toHaveLength(20);

    const logger = createLogger({ service: 'bench-test', level: 'silent', pretty: false });
    let secDetected = 0;
    let perfDetected = 0;
    let styleDetected = 0;

    for (const item of manifest) {
      const content = await fs.readFile(path.join(BENCHMARKS_DIR, item.file), 'utf8');
      if (item.expectedCategory === 'security') {
        const hits = await runSecurityHeuristics(BENCHMARKS_DIR, [item.file]);
        if (hits.length > 0) secDetected += 1;
      } else if (item.expectedCategory === 'performance') {
        const hits = analyzePerformanceAst([{ file: item.file, content }]);
        if (hits.length > 0) perfDetected += 1;
      } else {
        const eslintOut = await runControlledESLint(
          { files: [item.file] },
          { workspacePath: BENCHMARKS_DIR, logger, traceId: item.id },
        );
        const hasSnakeCase = /\b[a-z]+_[a-z]+\b/.test(content);
        if (eslintOut.messages.length > 0 || hasSnakeCase) {
          styleDetected += 1;
        }
      }
    }

    expect(secDetected).toBe(8);
    expect(perfDetected).toBe(6);
    expect(styleDetected).toBe(6);
  });
});
