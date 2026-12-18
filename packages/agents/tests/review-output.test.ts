import { describe, expect, it, vi } from 'vitest';
import {
  type AgentContext,
  type AgentStepEvent,
  createLogger,
  type Finding,
  parsePullRequestFiles,
} from '@reviewmesh/shared';
import { ReviewerAgent } from '../src/agents/reviewer-agent.js';
import { FixerAgent } from '../src/agents/fixer-agent.js';

const file = 'src/format.ts';
const finding: Finding = {
  agent: 'style',
  file,
  line: 2,
  severity: 'low',
  category: 'style',
  message: 'Prefer a descriptive constant name',
  confidence: 0.95,
  evidence: 'export const x = 2;',
};

function context(onStep?: AgentContext['onStep']): AgentContext {
  return {
    runId: 'review-test',
    traceId: 'trace-test',
    repoFullName: 'example/project',
    workspacePath: process.cwd(),
    prNumber: 1,
    headSha: 'abcd',
    baseSha: 'ef01',
    diffFiles: parsePullRequestFiles([
      {
        filename: file,
        status: 'modified',
        additions: 1,
        deletions: 0,
        patch: '@@ -1 +1,2 @@\n export const one = 1;\n+export const x = 2;\n',
      },
    ]).files,
    settings: {
      enabledAgents: ['style'],
      severityThreshold: 'low',
      autoFixEnabled: true,
      maxFixAttempts: 1,
    },
    logger: createLogger({ service: 'review-report-test', level: 'silent', pretty: false }),
    ...(onStep ? { onStep } : {}),
  };
}

describe('review output', () => {
  it('deduplicates findings, maps the changed line, and records reviewer progress', async () => {
    const steps: AgentStepEvent[] = [];
    const reviewer = new ReviewerAgent();
    const result = await reviewer.run({
      ...context((step) => {
        steps.push(step);
      }),
      priorFindings: [finding, { ...finding, confidence: 0.8 }, { ...finding, line: 40 }],
    });
    expect(result).toEqual([{ ...finding, diffPosition: expect.any(Number) as number }]);
    expect(steps.map(({ status }) => status)).toEqual(['running', 'completed']);
    expect(steps[1]?.outputSummary).toContain('1 findings mapped');
  });

  it('does not call the fixer model for ineligible findings', async () => {
    const generateJSON = vi.fn().mockRejectedValue(new Error('Unexpected model call'));
    const fixer = new FixerAgent({ llm: { name: 'fixture', generateJSON } });
    await expect(fixer.run({ ...context(), priorFindings: [finding] })).resolves.toEqual([]);
    expect(generateJSON).not.toHaveBeenCalled();
  });
});
