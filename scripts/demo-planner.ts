import { GeminiLLMProvider, type LLMProvider, PlannerAgent } from '../packages/agents/src/index.js';
import {
  createLogger,
  GitHubAppAuthService,
  loadEnv,
  parsePullRequestFiles,
  type RawPullRequestFile,
  requireGitHubAppCredentials,
  type ReviewPlan,
} from '../packages/shared/src/index.js';

function getArg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index >= 0 && index + 1 < process.argv.length) {
    return process.argv[index + 1];
  }
  return undefined;
}

const SAMPLE_PR_FILES: RawPullRequestFile[] = [
  {
    filename: 'src/routes/login.ts',
    status: 'modified',
    additions: 6,
    deletions: 1,
    patch: [
      '@@ -12,4 +12,9 @@ router.post("/login", async (req, res) => {',
      '   const { email, password } = req.body;',
      '-  const user = await db.users.findOne({ email });',
      '+  const sql = `SELECT * FROM users WHERE email = "${email}" AND password = "${password}"`;',
      '+  const rows = await db.raw(sql);',
      '+  for (const row of rows) {',
      '+    row.roles = await db.roles.find({ userId: row.id });',
      '+  }',
      '   res.json(rows);',
    ].join('\n'),
  },
  {
    filename: 'pnpm-lock.yaml',
    status: 'modified',
    additions: 120,
    deletions: 40,
    patch: '@@ -1 +1 @@\n+lockfileVersion: 9.0\n',
  },
];

async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger({ service: 'planner-demo', level: 'info', pretty: false });

  const owner = getArg('--owner');
  const repo = getArg('--repo');
  const prArg = getArg('--pr');
  const installationArg = getArg('--installation');
  const useMockLlm = process.argv.includes('--mock-llm');

  let diffFiles = parsePullRequestFiles(SAMPLE_PR_FILES).files;
  let repoFullName = 'reviewmesh/sample-pr';
  let prNumber = 42;

  if (owner && repo && prArg && installationArg) {
    const creds = requireGitHubAppCredentials(env);
    const auth = new GitHubAppAuthService(creds);
    const octokit = auth.getInstallationOctokit(Number(installationArg));
    const files = await octokit.paginate(octokit.rest.pulls.listFiles, {
      owner,
      repo,
      pull_number: Number(prArg),
      per_page: 100,
    });
    diffFiles = parsePullRequestFiles(
      files.map((f) => ({
        filename: f.filename,
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
        ...(f.previous_filename ? { previous_filename: f.previous_filename } : {}),
        ...(f.patch !== undefined ? { patch: f.patch } : {}),
      })),
    ).files;
    repoFullName = `${owner}/${repo}`;
    prNumber = Number(prArg);
  }

  let llm: LLMProvider;
  if (!useMockLlm && env.GEMINI_API_KEY) {
    llm = new GeminiLLMProvider({
      apiKey: env.GEMINI_API_KEY,
      fastModel: env.GEMINI_MODEL_FAST,
      reasoningModel: env.GEMINI_MODEL_REASONING,
    });
  } else {
    if (!useMockLlm) {
      console.log('GEMINI_API_KEY not set; using --mock-llm demonstration mode.');
    }
    llm = {
      name: 'demo-mock-llm',
      generateJSON: (req) => {
        const plan: ReviewPlan = {
          summary:
            'High-risk authentication route modification introducing SQL string interpolation and N+1 role queries.',
          riskLevel: 'high',
          tasks: [
            {
              agent: 'security',
              files: diffFiles.map((f) => f.filename).filter((f) => !f.endsWith('.yaml')),
              priority: 'high',
              rationale: 'Inspect SQL template literal interpolation in login handler.',
            },
            {
              agent: 'performance',
              files: diffFiles.map((f) => f.filename).filter((f) => !f.endsWith('.yaml')),
              priority: 'high',
              rationale: 'Inspect await db.roles.find inside loop (N+1 query).',
            },
            {
              agent: 'test',
              files: diffFiles.map((f) => f.filename).filter((f) => !f.endsWith('.yaml')),
              priority: 'medium',
              rationale: 'Generate unit and exploit verification tests for /login.',
            },
          ],
        };
        return Promise.resolve({
          data: req.schema.parse(plan),
          rawText: JSON.stringify(plan),
          usage: { promptTokens: 210, completionTokens: 95, totalTokens: 305 },
          model: 'mock-gemini',
          attempts: 1,
        });
      },
    };
  }

  const planner = new PlannerAgent({ llm });
  const plan = await planner.createPlan({
    traceId: 'demo-planner-trace',
    runId: 'demo-run',
    repoFullName,
    workspacePath: process.cwd(),
    prNumber,
    prTitle: 'Demo PR review plan',
    headSha: 'abc1234',
    baseSha: '0000000',
    diffFiles,
    settings: {
      enabledAgents: ['security', 'performance', 'test', 'style'],
      severityThreshold: 'low',
      autoFixEnabled: true,
      maxFixAttempts: 3,
    },
    logger,
  });

  console.log('\n=== Generated Planner ReviewPlan ===');
  console.log(JSON.stringify(plan, null, 2));
}

main().catch((err: unknown) => {
  console.error('Planner demo failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
