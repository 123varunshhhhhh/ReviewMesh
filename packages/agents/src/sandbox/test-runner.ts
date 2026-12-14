import type { RunInSandboxOutput } from '../tools/tool-registry.js';

export interface JestAssertionSummary {
  title: string;
  fullName: string;
  status: 'passed' | 'failed' | 'pending' | 'skipped' | 'todo';
  failureMessages: string[];
}

export interface JestRunSummary {
  success: boolean;
  numTotalTests: number;
  numPassedTests: number;
  numFailedTests: number;
  assertions: JestAssertionSummary[];
  rawFailureDetails: string[];
  parseError?: string;
}

export function buildSandboxJestConfig(): string {
  return `module.exports = {
  testEnvironment: 'node',
  transform: {
    '^.+\\\\.[tj]sx?$': ['ts-jest', {
      isolatedModules: true,
      diagnostics: false,
      tsconfig: {
        module: 'commonjs',
        target: 'ES2022',
        esModuleInterop: true,
        allowJs: true,
      },
    }],
  },
  moduleNameMapper: {
    '^(\\\\.{1,2}/.*)\\\\.js$': '$1',
  },
};
`;
}

export function buildJestCommand(testFiles: readonly string[]): string[] {
  return ['jest', '--json', '--forceExit', '--no-cache', '--runInBand', ...testFiles];
}

function extractJsonObject(text: string): string | undefined {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return undefined;
  return text.slice(start, end + 1);
}

export function parseJestSandboxResult(output: RunInSandboxOutput): JestRunSummary {
  if (output.timedOut) {
    return {
      success: false,
      numTotalTests: 0,
      numPassedTests: 0,
      numFailedTests: 0,
      assertions: [],
      rawFailureDetails: [`Sandbox execution timed out after ${output.durationMs}ms`],
      parseError: 'timeout',
    };
  }

  const candidateJson = extractJsonObject(output.stdout);
  if (candidateJson) {
    try {
      const parsed = JSON.parse(candidateJson) as {
        success?: boolean;
        numTotalTests?: number;
        numPassedTests?: number;
        numFailedTests?: number;
        testResults?: Array<{
          message?: string;
          status?: string;
          assertionResults?: Array<{
            title?: string;
            fullName?: string;
            status?: string;
            failureMessages?: string[];
          }>;
        }>;
      };

      const assertions: JestAssertionSummary[] = [];
      const rawFailureDetails: string[] = [];

      for (const suite of parsed.testResults ?? []) {
        if (suite.message && suite.status === 'failed') {
          rawFailureDetails.push(suite.message.slice(0, 1000));
        }
        for (const item of suite.assertionResults ?? []) {
          const status =
            item.status === 'passed' ||
            item.status === 'failed' ||
            item.status === 'pending' ||
            item.status === 'skipped' ||
            item.status === 'todo'
              ? item.status
              : 'failed';
          const failures = item.failureMessages ?? [];
          if (failures.length > 0) {
            rawFailureDetails.push(...failures.map((m) => m.slice(0, 1000)));
          }
          assertions.push({
            title: item.title ?? 'unnamed test',
            fullName: item.fullName ?? item.title ?? 'unnamed test',
            status,
            failureMessages: failures,
          });
        }
      }

      return {
        success: Boolean(parsed.success),
        numTotalTests: parsed.numTotalTests ?? assertions.length,
        numPassedTests:
          parsed.numPassedTests ?? assertions.filter((a) => a.status === 'passed').length,
        numFailedTests:
          parsed.numFailedTests ?? assertions.filter((a) => a.status === 'failed').length,
        assertions,
        rawFailureDetails,
      };
    } catch {
      // Fall through to stderr summary
    }
  }

  const combinedErr = [output.stderr, output.stdout].filter(Boolean).join('\n').trim();
  return {
    success: output.exitCode === 0,
    numTotalTests: 0,
    numPassedTests: 0,
    numFailedTests: output.exitCode === 0 ? 0 : 1,
    assertions: [],
    rawFailureDetails: combinedErr
      ? [combinedErr.slice(0, 1500)]
      : ['Unknown Jest execution failure'],
    parseError: 'missing_jest_json',
  };
}

/**
 * Determines whether a failed exploit regression test genuinely reproduced a vulnerability
 * (assertion failure against malicious payload) rather than failing due to syntax/import errors.
 */
export function isExploitReproduced(summary: JestRunSummary): boolean {
  // A reproduced exploit means tests *failed* with assertion failures (not syntax errors)
  if (summary.success) return false; // Passing tests don't reproduce exploits
  if (summary.numTotalTests === 0 || summary.numFailedTests === 0) return false;

  const hasBrokenTestError = summary.rawFailureDetails.some((msg) =>
    /(?:SyntaxError|Cannot find module|ENOENT|ReferenceError: .* is not defined|TypeError: .* is not a function)/i.test(
      msg,
    ),
  );
  if (hasBrokenTestError && summary.assertions.length === 0) {
    return false;
  }

  const hasAssertionFailure = summary.assertions.some(
    (a) =>
      a.status === 'failed' &&
      a.failureMessages.some(
        (m) =>
          /expect\(|Expected|Received|AssertionError|EXPLOIT_REPRODUCED/i.test(m) &&
          !/SyntaxError|Cannot find module/i.test(m),
      ),
  );

  return hasAssertionFailure;
}
