import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { z } from 'zod';
import {
  resolveSafeWorkspacePath,
  type RunSemgrepInputSchema,
  type RunSemgrepOutput,
  type SemgrepRawFinding,
  type ToolExecutionContext,
} from './tool-registry.js';

const execFileAsync = promisify(execFile);

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SECURITY_RULES_PATH = path.resolve(
  MODULE_DIR,
  '../../rules/reviewmesh-security.yml',
);

interface HeuristicRule {
  ruleId: string;
  severity: string;
  regex: RegExp;
  message: string;
}

const HEURISTIC_SECURITY_RULES: HeuristicRule[] = [
  {
    ruleId: 'reviewmesh.heuristic.sql-injection',
    severity: 'ERROR',
    regex: /(?:SELECT|INSERT|UPDATE|DELETE)\b[^;\n]*(?:\$\{[^}]+\}|["'`]\s*\+(?:\s*[a-zA-Z_$]|$))/i,
    message: 'SQL query uses string concatenation or template interpolation with dynamic values.',
  },
  {
    ruleId: 'reviewmesh.heuristic.hardcoded-secret',
    severity: 'ERROR',
    regex:
      /(?:secret|api[_-]?key|jwt[_-]?secret|password|private[_-]?key|aws[_-]?secret)\s*[:=]\s*['"][A-Za-z0-9_/+=-]{8,}['"]/i,
    message: 'Hardcoded secret or credential literal detected in source code.',
  },
  {
    ruleId: 'reviewmesh.heuristic.unsafe-eval',
    severity: 'ERROR',
    regex: /\b(?:eval\s*\(|new\s+Function\s*\()/,
    message: 'Dynamic code execution via eval() or new Function() introduces code injection risk.',
  },
  {
    ruleId: 'reviewmesh.heuristic.command-injection',
    severity: 'ERROR',
    regex: /\b(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{[^}]+\}|[^)]*\+\s*[a-zA-Z_$])/,
    message: 'Shell command executed with concatenated or interpolated dynamic input.',
  },
  {
    ruleId: 'reviewmesh.heuristic.path-traversal',
    severity: 'ERROR',
    regex:
      /(?:\b(?:readFile|readFileSync|createReadStream|writeFile|writeFileSync)\s*\([^)\n]*(?:req\.(?:query|params|body)|path\.join\s*\([^)\n]*req\.)|\bpath\.(?:join|resolve)\s*\([^)\n]*req\.(?:query|params|body))/,
    message: 'Filesystem operation uses request input without path-boundary sanitization.',
  },
  {
    ruleId: 'reviewmesh.heuristic.weak-random-token',
    severity: 'WARNING',
    regex: /(?:token|secret|reset|otp|session|key)[^\n]*Math\.random\s*\(\s*\)/i,
    message: 'Math.random() used to generate security-sensitive token or key.',
  },
  {
    ruleId: 'reviewmesh.heuristic.insecure-tls',
    severity: 'ERROR',
    regex: /rejectUnauthorized\s*:\s*false/,
    message: 'TLS certificate verification disabled via rejectUnauthorized: false.',
  },
  {
    ruleId: 'reviewmesh.heuristic.xss-dom',
    severity: 'ERROR',
    regex: /dangerouslySetInnerHTML|\.innerHTML\s*=/,
    message: 'Unsanitized HTML assignment risks Cross-Site Scripting (XSS).',
  },
  {
    ruleId: 'reviewmesh.heuristic.missing-auth-or-jwt-bypass',
    severity: 'ERROR',
    regex: /(?:jwt\.decode\s*\(|algorithms\s*:\s*\[[^\]]*['"]none['"]|verify\s*:\s*false)/i,
    message: 'JWT decoded without signature verification or allows insecure "none" algorithm.',
  },
];

export async function runSecurityHeuristics(
  workspacePath: string,
  relativeFiles: readonly string[],
): Promise<SemgrepRawFinding[]> {
  const findings: SemgrepRawFinding[] = [];

  for (const relFile of relativeFiles) {
    let fullPath: string;
    try {
      fullPath = resolveSafeWorkspacePath(workspacePath, relFile);
    } catch {
      continue;
    }

    const content = await fs.readFile(fullPath, 'utf8').catch(() => '');
    if (!content) continue;

    const lines = content.replace(/\r\n/g, '\n').split('\n');
    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineText = lines[idx] ?? '';
      for (const rule of HEURISTIC_SECURITY_RULES) {
        if (rule.regex.test(lineText)) {
          findings.push({
            ruleId: rule.ruleId,
            file: relFile.replaceAll('\\', '/'),
            line: idx + 1,
            severity: rule.severity,
            message: rule.message,
          });
        }
      }
    }
  }

  return findings;
}

export async function runSemgrepWithFallback(
  input: z.output<typeof RunSemgrepInputSchema>,
  ctx: ToolExecutionContext,
  options?: { rulesPath?: string },
): Promise<RunSemgrepOutput> {
  const safeFiles = input.files.map((file) => resolveSafeWorkspacePath(ctx.workspacePath, file));
  const rulesPath = options?.rulesPath ?? DEFAULT_SECURITY_RULES_PATH;
  const configArg = input.config === 'auto' ? rulesPath : input.config;

  let cliAvailable = false;
  let cliError: string | undefined;
  const cliFindings: SemgrepRawFinding[] = [];

  try {
    const { stdout } = await execFileAsync(
      'semgrep',
      ['--json', '--quiet', '--config', configArg, ...safeFiles],
      { cwd: ctx.workspacePath, timeout: 25_000, maxBuffer: 5 * 1024 * 1024 },
    );
    cliAvailable = true;
    const parsed = JSON.parse(stdout) as {
      results?: Array<{
        check_id?: string;
        path?: string;
        start?: { line?: number };
        end?: { line?: number };
        extra?: { severity?: string; message?: string };
      }>;
    };
    const root = path.resolve(ctx.workspacePath);
    for (const item of parsed.results ?? []) {
      cliFindings.push({
        ruleId: item.check_id ?? 'semgrep-rule',
        file: item.path
          ? path.relative(root, path.resolve(ctx.workspacePath, item.path)).replaceAll('\\', '/')
          : 'unknown',
        line: item.start?.line ?? 1,
        ...(item.end?.line !== undefined ? { endLine: item.end.line } : {}),
        severity: item.extra?.severity ?? 'WARNING',
        message: item.extra?.message ?? 'Semgrep rule matched',
      });
    }
  } catch (err) {
    cliError = err instanceof Error ? err.message : String(err);
  }

  const heuristicFindings = await runSecurityHeuristics(ctx.workspacePath, input.files);
  const merged = [...cliFindings];
  for (const h of heuristicFindings) {
    const alreadyCovered = merged.some((c) => c.file === h.file && Math.abs(c.line - h.line) <= 1);
    if (!alreadyCovered) {
      merged.push(h);
    }
  }

  return {
    available: cliAvailable,
    findings: merged,
    ...(!cliAvailable && cliError ? { error: cliError } : {}),
  };
}
