# ReviewMesh — Implementation Plan

> **Project**: ReviewMesh — Multi-Agent Code Review & Automated Bug-Fix System (GitHub App)
> **Methodology**: Phased delivery (Phases 1–8), strict TypeScript (no `any`), unit + smoke tested per phase, conventional commits per subtask.

---

## 1. Architecture Diagram

```mermaid
flowchart TB
    GH["GitHub (PR Webhooks, Octokit REST, OAuth)"]
    WEB["apps/web (React + Vite + Tailwind + shadcn/ui + Recharts)"]
    API["apps/api (Fastify + Zod + Socket.io Server)"]
    REDIS[("Redis (Idempotency Keys, BullMQ Queues, Pub/Sub)")]
    MONGO[("MongoDB (Repos, PRs, Runs, Steps, Findings, Embeddings)")]
    WORKER["apps/worker (BullMQ Consumer + DLQ Handler)"]
    ORCH["Agent Orchestrator (packages/agents)"]
    LLM["LLMProvider Interface (Gemini API Implementation)"]
    SANDBOX["Docker Sandbox (dockerode: no-net, RO rootfs, caps)"]

    GH -- "POST /webhooks/github (HMAC-SHA256)" --> API
    API -- "1. Verify sig & SET NX deliveryId\n2. Enqueue review-pr job\n3. Return 200 immediately" --> REDIS
    API -- "Read/Write API + OAuth" --> MONGO
    WEB <-- "REST + React Query" --> API
    WEB <-- "Socket.io (Live Agent Trace)" --> API

    REDIS -- "BullMQ job + traceId" --> WORKER
    REDIS -- "Pub/Sub Trace Events" --> API
    WORKER -- "Publish Step/Status Events" --> REDIS
    WORKER -- "Persist Runs, Steps, Findings" --> MONGO
    WORKER --> ORCH

    ORCH --> PLANNER["1. Planner Agent"]
    PLANNER --> SEC["2. Security Agent (Semgrep + LLM)"]
    PLANNER --> PERF["3. Performance Agent (AST + LLM)"]
    PLANNER --> STYLE["4. Style Agent (ESLint + Repo RAG)"]
    PLANNER --> TEST["5. Test Agent (Unit + Exploit Tests)"]
    SEC & PERF & STYLE & TEST --> REV["6. Reviewer Agent (Dedupe, Rank, Map Lines)"]
    REV --> FIX["7. Fixer Agent (Patch + Verify in Sandbox)"]

    SEC & PERF & STYLE & TEST & FIX --> LLM
    TEST & FIX --> SANDBOX
    ORCH -- "Fetch Diff / Post Review, Checks & Fix PR" --> GH
```

### Real-Time Trace Flow (Worker -> Dashboard)

Because `apps/api` and `apps/worker` run as independent processes (matching Render's Web Service + Background Worker architecture), `apps/worker` emits structured trace events (`run:status`, `step:started`, `step:completed`, `finding:created`, `fix:status`) to both MongoDB (`AgentStep`) and a Redis Pub/Sub channel (`reviewmesh:trace:<runId>`). `apps/api` subscribes to Redis and broadcasts updates to clients joined to the matching Socket.io room.

---

## 2. Monorepo Folder Structure

```text
ReviewMesh/
├── .github/
│   └── workflows/
│       └── ci.yml                     # Lint, typecheck, and Vitest on PR/push
├── .husky/
│   └── pre-commit                     # Lint-staged + typecheck gate
├── apps/
│   ├── api/                           # Fastify HTTP server + Socket.io + GitHub Webhook & OAuth
│   │   ├── src/
│   │   │   ├── routes/                # health, webhooks, auth, repos, runs, findings, analytics
│   │   │   ├── services/              # github-auth, webhook-verifier, idempotency, socket-bridge
│   │   │   ├── middleware/            # auth-guard, error-handler, trace-id
│   │   │   ├── app.ts                 # Fastify app builder (testable via inject)
│   │   │   └── server.ts              # Process entry point
│   │   ├── tests/
│   │   └── package.json
│   ├── worker/                        # BullMQ worker process + DLQ + workspace manager
│   │   ├── src/
│   │   │   ├── queues/                # review-processor, dlq-handler
│   │   │   ├── services/              # diff-fetcher, workspace-clone, github-publisher, trace-emitter
│   │   │   └── index.ts
│   │   ├── tests/
│   │   └── package.json
│   └── web/                           # React + Vite + Tailwind + shadcn/ui dashboard
│       ├── src/
│       │   ├── design-system/         # CSS tokens, theme provider (light/dark), primitives
│       │   ├── components/            # TripTimeline, DiffViewer, SeverityChip, NavShell, EmptyState
│       │   ├── pages/                 # Home, Repos, ReviewDetail, Findings, Settings, Analytics, AuthCallback
│       │   ├── hooks/                 # useSocketTrace, useReviewQueries
│       │   └── lib/                   # api-client, auth-store, formatters
│       ├── e2e/                       # Playwright smoke tests
│       └── package.json
├── packages/
│   ├── shared/                        # Contracts, Zod env & domain schemas, Mongoose models, logger, Redis/BullMQ
│   │   ├── src/
│   │   │   ├── config/                # env.ts (Zod validated), constants.ts
│   │   │   ├── types/                 # agent.ts, finding.ts, diff.ts, trace.ts, github.ts
│   │   │   ├── db/                    # mongoose.ts + models (Repository, PullRequest, ReviewRun, AgentStep, Finding, StyleChunk, User)
│   │   │   ├── queue/                 # redis.ts, queue-names.ts, job-payloads.ts
│   │   │   ├── github/                # app-auth.ts (JWT -> installation token)
│   │   │   └── logger/                # pino structured logger with traceId child helper
│   │   ├── tests/
│   │   └── package.json
│   └── agents/                        # LLMProvider, BaseAgent, ToolRegistry, DiffChunker, 7 Agents, Sandbox
│       ├── src/
│       │   ├── llm/                   # LLMProvider.ts, GeminiProvider.ts (JSON-mode + Zod retry)
│       │   ├── core/                  # BaseAgent.ts, ToolRegistry.ts, DiffChunker.ts, Orchestrator.ts
│       │   ├── tools/                 # readFile, runSemgrep, runESLint, searchRepo, astAnalyzer, ragIndexer
│       │   ├── sandbox/               # DockerSandbox.ts (dockerode), TestRunner.ts, SandboxImage/
│       │   ├── agents/                # PlannerAgent, SecurityAgent, PerformanceAgent, StyleAgent, TestAgent, ReviewerAgent, FixerAgent
│       │   └── index.ts
│       ├── tests/
│       └── package.json
├── benchmarks/                        # Seeded vulnerable/buggy snippets + benchmark runner + JSON/MD report generator
├── docs/
│   ├── GITHUB_APP_SETUP.md            # Step-by-step GitHub App & OAuth registration guide
│   └── DEPLOYMENT.md                  # Render + Vercel deployment & production env guide
├── docker/
│   └── sandbox.Dockerfile             # Isolated Node + Jest/Vitest runner image (non-root user)
├── docker-compose.yml                 # Local Redis + MongoDB (+ optional mongo-express)
├── .env.example
├── package.json                       # Workspace scripts + root dev tooling
├── pnpm-workspace.yaml
├── tsconfig.base.json                 # Strict TS base config (strict: true, noImplicitAny, exactOptionalPropertyTypes)
└── vitest.workspace.ts
```

---

## 3. Data Models & Core Contracts

### 3.1 Core Agent & Finding Interfaces (`packages/shared`)

```ts
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type AgentName =
  'planner' | 'security' | 'performance' | 'test' | 'style' | 'reviewer' | 'fixer';

export interface Finding {
  file: string;
  line: number; // New-file line number mapped to diff hunk
  endLine?: number;
  severity: Severity;
  category: 'security' | 'performance' | 'correctness' | 'style' | 'testing';
  message: string;
  confidence: number; // 0.0 - 1.0
  evidence: string; // Code snippet, Semgrep rule output, AST path, or test output
  suggestedFix?: string;
  // Extended metadata populated during pipeline
  agent?: AgentName;
  ruleId?: string;
  verified?: boolean; // True if TestAgent reproduced the bug / exploit in Docker sandbox
  exploitOutput?: string;
}

export interface AgentContext {
  traceId: string;
  runId: string;
  repoFullName: string;
  workspacePath: string; // Isolated local directory for this PR snapshot
  prNumber: number;
  headSha: string;
  baseSha: string;
  diffFiles: DiffFile[];
  priorFindings?: Finding[]; // Passed to TestAgent, ReviewerAgent, FixerAgent
  targetFiles?: string[]; // Assigned by PlannerAgent
  settings: RepoAgentSettings;
}

export interface LLMProvider {
  readonly name: string;
  generateJSON<T>(params: {
    systemPrompt: string;
    userPrompt: string;
    schema: z.ZodType<T>;
    modelTier?: 'fast' | 'reasoning';
    maxRetries?: number;
  }): Promise<{ data: T; usage: TokenUsage }>;
}
```

### 3.2 MongoDB Models (`packages/shared/src/db/models`)

| Model           | Key Fields & Indexes                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Purpose                                                                              |
| :-------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| **Repository**  | `githubRepoId` (unique), `owner`, `name`, `fullName`, `installationId`, `defaultBranch`, `settings: { enabledAgents, severityThreshold, autoFixEnabled, maxFixAttempts }`, `lastIndexedSha`                                                                                                                                                                                                                                                                            | Tracks installed repos and per-repo agent/severity settings.                         |
| **PullRequest** | `repositoryId` (ref), `githubPrId`, `prNumber`, `title`, `author`, `headBranch`, `baseBranch`, `headSha`, `status` (`open` \| `closed` \| `merged`). Unique index `(repositoryId, prNumber)`.                                                                                                                                                                                                                                                                          | Tracks PR metadata and latest known commit SHA.                                      |
| **ReviewRun**   | `traceId` (unique), `repositoryId`, `pullRequestId`, `prNumber`, `headSha`, `deliveryId` (unique), `status` (`queued` \| `reviewing` \| `completed` \| `failed` \| `partial`), `plan` (JSON), `summary`, `severityCounts`, `totalTokens`, `estimatedCostUsd`, `durationMs`, `githubReviewId`, `githubCheckRunId`, `fixPrNumber`, `fixPrUrl`, `error`. Unique compound index `(repositoryId, prNumber, headSha)` enforces **never reviewing the same PR commit twice**. | Primary execution record for each PR review lifecycle.                               |
| **AgentStep**   | `runId` (ref), `traceId` (indexed), `agent`, `stepNumber`, `actionType` (`plan` \| `tool_call` \| `llm_call` \| `verify` \| `fix`), `toolName`, `status` (`running` \| `completed` \| `failed` \| `skipped`), `inputSummary`, `outputSummary`, `tokensUsed`, `durationMs`, `error`.                                                                                                                                                                                    | Granular audit trail powering structured observability & the UI trip-style timeline. |
| **Finding**     | `runId` (ref), `repositoryId` (ref), `agent`, `file`, `line`, `endLine`, `diffPosition`, `severity`, `category`, `message`, `confidence`, `evidence`, `suggestedFix`, `ruleId`, `verified`, `exploitTestCode`, `exploitOutput`, `postedToGitHub`, `fixStatus` (`none` \| `fixed` \| `failed`). Indexed by `(runId, severity)` and `(repositoryId, category)`.                                                                                                          | Persistent deduplicated findings with sandbox exploit verification & fix status.     |
| **StyleChunk**  | `repositoryId` (ref), `filePath`, `symbolName`, `content`, `embedding` (`number[]`), `commitSha`. Indexed by `repositoryId`.                                                                                                                                                                                                                                                                                                                                           | Repo code snippets & embeddings for Style Agent RAG comparisons.                     |
| **User**        | `githubUserId` (unique), `login`, `avatarUrl`, `name`, `encryptedAccessToken` (or session-scoped), `accessibleRepoIds`.                                                                                                                                                                                                                                                                                                                                                | Authenticated dashboard users via GitHub OAuth.                                      |

---

## 4. API & Realtime Event Specification

### 4.1 REST API (`apps/api`)

| Method & Path                       | Auth        | Purpose                                                                                                                                                                |
| :---------------------------------- | :---------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                       | Public      | Returns `{ status: 'ok', services: { mongo, redis }, uptime }` (HTTP 503 if dependencies down).                                                                        |
| `POST /webhooks/github`             | HMAC-SHA256 | Verifies `X-Hub-Signature-256`, checks `X-GitHub-Delivery` + `(repo, pr, headSha)` idempotency, enqueues BullMQ job, **returns 200 immediately**.                      |
| `GET /api/auth/github`              | Public      | Redirects to GitHub OAuth authorize URL with CSRF `state` cookie.                                                                                                      |
| `GET /api/auth/github/callback`     | Public      | Exchanges OAuth code, creates/updates `User`, sets `HttpOnly` signed session JWT cookie.                                                                               |
| `POST /api/auth/logout`             | Session     | Clears session cookie.                                                                                                                                                 |
| `GET /api/auth/me`                  | Session     | Returns current logged-in GitHub user profile.                                                                                                                         |
| `GET /api/repos`                    | Session     | Lists repositories installed/accessible to the user with latest review stats.                                                                                          |
| `PATCH /api/repos/:repoId/settings` | Session     | Zod-validated update for `enabledAgents`, `severityThreshold`, `autoFixEnabled`.                                                                                       |
| `GET /api/runs`                     | Session     | Paginated/searchable list of `ReviewRun`s (filter by repo, status, query).                                                                                             |
| `GET /api/runs/:runId`              | Session     | Full run detail: PR info, Planner plan, `AgentStep[]`, `Finding[]`, PR diff hunks, fix PR status.                                                                      |
| `POST /api/runs/:runId/retry`       | Session     | Re-queues a failed run (explicit user override).                                                                                                                       |
| `POST /api/runs/:runId/fix`         | Session     | Manually triggers Fixer Agent for selected/critical findings on a run ("Open fix PR" button).                                                                          |
| `GET /api/findings`                 | Session     | Cross-repo findings explorer (filter by `severity`, `agent`, `verified`, `file`, `category`).                                                                          |
| `GET /api/analytics`                | Session     | Aggregated metrics: detection rate, false-positive rate (verified vs unverified), avg review duration, fix success rate, token cost per review, benchmark comparisons. |

### 4.2 Socket.io Events (`apps/api` <-> `apps/web`)

- Client joins room: `socket.emit('subscribe:run', { runId })` or `socket.emit('subscribe:repo', { repoId })` (authenticated via session cookie handshake).
- Server broadcasts:
  - `run:status` — `{ runId, status, summary, severityCounts }`
  - `step:started` / `step:completed` — `{ runId, step }` (drives live Trip Timeline updates)
  - `finding:added` — `{ runId, finding }`
  - `fix:progress` — `{ runId, attempt, status, fixPrUrl? }`

---

## 5. Multi-Agent Engine & Sandbox Design

### 5.1 Execution Controls (`BaseAgent`)

Every agent extends `BaseAgent` and adheres to a bounded ReAct / structured pipeline loop:

- `MAX_STEP_LIMIT`: Hard cap per agent (default `6`, configurable per agent).
- `STEP_TIMEOUT_MS`: `Promise.race` abort controller per step (default `30_000 ms`, sandbox steps `45_000 ms`).
- **Retry with Exponential Backoff**: LLM JSON parse errors / 429s retry up to `3` times (`1s -> 2s -> 4s + jitter`); Zod schema validation feeds exact validation errors back into the LLM correction prompt.
- **Token Budget**: `TokenBudgetTracker` shared at run level + per-agent allocation; cleanly aborts further LLM calls if budget is exhausted and returns best findings gathered so far.
- **Tracing**: Every step and tool call emits a structured `pino` log (`traceId`, `runId`, `agent`, `stepNumber`) and writes an `AgentStep` document.

### 5.2 Agent Roles & Tooling

1. **Planner Agent (Orchestrator)**: Reads PR metadata, file list, and chunked diffs (`DiffChunker` splits large PRs by file/hunk within token limits); emits a Zod-validated `ReviewPlan` specifying which specialists run on which files/chunks.
2. **Security Agent**: Runs `runSemgrep` (custom + OWASP rulesets on changed files) + LLM triage to filter false positives, spot missing auth/validation, unsafe `eval`, SQL injection, and hardcoded secrets.
3. **Performance Agent**: Uses `ts-morph` AST traversal to detect nested loops (`O(n^2)+`), DB/network calls inside loops (N+1 pattern), unbounded allocations/listeners, and missing query limits/indexes, refined with LLM reasoning.
4. **Style Agent**: Runs programmatic `ESLint` (using a **controlled built-in flat config**, never executing untrusted repo `.eslintrc` JS files on the host!) + RAG cosine-similarity lookup against `StyleChunk` embeddings from the target repo's existing codebase to catch naming/pattern drift and dead code.
5. **Test Agent**: Generates targeted unit tests (Jest/Vitest matching target repo or sandbox default) for changed functions and **exploit proof tests** for candidate security findings (e.g., crafted SQLi/XSS/command-injection input calling the target handler against mocked/in-memory stubs). Runs inside Docker sandbox; marks `verified: true` when exploit reproduces.
6. **Reviewer Agent**: Aggregates specialist outputs, deduplicates overlapping `(file, near-line, category)` findings, drops findings below confidence threshold, ranks by severity + verification status, and maps each finding to exact GitHub diff `(path, line, side)` coordinates (falling back to PR summary for lines outside diff hunks).
7. **Fixer Agent**: Runs for `critical` + `verified` findings (or manual UI trigger). Generates minimal unified patch, applies it in an isolated workspace, runs existing + Test Agent tests inside the Docker sandbox, retries up to **3 attempts** on test failure, and **only if all tests pass**, creates a new branch (`reviewmesh/fix-pr-<n>-<shortSha>`) and opens a follow-up PR referencing the original PR. **Never pushes to the user's PR branch.**

### 5.3 Docker Sandbox Hardening (`dockerode`)

- Ephemeral container per test/fix execution from a minimal custom `reviewmesh/sandbox-node:22` image running as non-root (`USER node`).
- `HostConfig`:
  - `NetworkMode: 'none'` (zero outbound/inbound network)
  - `ReadonlyRootfs: true`
  - `Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=64m', '/sandbox': 'rw,nosuid,size=128m' }` (files copied in via Docker tar archive API `putArchive`, avoiding host bind-mount symlink/permission escapes)
  - `CapDrop: ['ALL']`, `SecurityOpt: ['no-new-privileges:true']`
  - `Memory: 512 * 1024 * 1024` (512 MB), `MemorySwap: 512 * 1024 * 1024`
  - `NanoCpus: 1_000_000_000` (1.0 vCPU), `PidsLimit: 64`
- Execution wrapped in a hard timeout (`30s` default); `finally` block always executes `container.kill()` (ignoring already-stopped) and `container.remove({ force: true })`.
- Concurrency bounded by an async semaphore (`MAX_SANDBOX_CONCURRENCY`, default `3`).

---

## 6. Phased Delivery Plan

| Phase                                         | Core Deliverables                                                                                                                                                                                                                                                                                                                                         | Tests & Demo Gate                                                                                                                                                                                                  |
| :-------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Foundation & GitHub App Setup**          | `git init`, `pnpm` monorepo (`apps/*`, `packages/*`), strict `tsconfig`, ESLint/Prettier, Husky, `docker-compose.yml` (Redis + Mongo), Zod config, `docs/GITHUB_APP_SETUP.md`, GitHub App JWT -> installation token service, `/health` route, GitHub Actions CI.                                                                                          | Vitest unit tests (config + GitHub JWT auth). **DEMO**: `docker compose up -d`, `GET /health` returns 200 OK, token generation script/test verified.                                                               |
| **2. Webhook Ingestion & Job Queue**          | `POST /webhooks/github` (HMAC-SHA256 verification, Redis delivery-ID idempotency, immediate `200`), BullMQ `review-pr` queue + worker + retry/backoff + DLQ, Octokit diff fetcher & unified diff hunk/line mapper, all Mongoose models.                                                                                                                   | Unit tests for signature verification, idempotency, diff parser, DLQ routing. **DEMO**: Opening a PR on a test repo persists a `ReviewRun` and logs parsed file hunks.                                             |
| **3. Agent Framework & Planner**              | `LLMProvider` interface + `GeminiProvider` (JSON mode + Zod auto-retry), `BaseAgent` (step cap, timeout, backoff, token budget, `AgentStep` tracing), `ToolRegistry`, `DiffChunker`, `PlannerAgent`, parallel specialist orchestration via `Promise.allSettled`.                                                                                          | Unit tests with mocked `LLMProvider` (invalid JSON recovery, step limit, token budget cap, partial failure tolerance). **DEMO**: Planner outputs a structured review plan for a real PR.                           |
| **4. Specialist Agents (Sec, Perf, Style)**   | `SecurityAgent` (Semgrep CLI + LLM triage), `PerformanceAgent` (`ts-morph` AST loop/N+1 detector + LLM), `StyleAgent` (controlled ESLint + Mongo `StyleChunk` Gemini embeddings RAG), `/benchmarks` seeded with 20 vulnerable snippets.                                                                                                                   | Unit tests for AST detector, Semgrep parser, RAG cosine retriever, agent outputs. **DEMO**: Running specialists on the 20 benchmark snippets prints structured findings with confidence scores.                    |
| **5. Docker Sandbox & Test Agent**            | `DockerSandbox` (`dockerode`, zero network, RO rootfs, CPU/RAM/PID caps, timeout, cleanup, concurrency cap), `TestAgent` (unit test gen + exploit-verification mode setting `verified: true`).                                                                                                                                                            | Security/resilience tests (network blocked, fork bomb/PID cap, infinite loop timeout, FS write outside `/tmp` blocked). **DEMO**: SQL-injection snippet receives `verified: true` via live exploit test in Docker. |
| **6. Reviewer, GitHub Comments & Fixer**      | `ReviewerAgent` (dedupe, confidence filter, severity rank, diff-line mapping), GitHub publisher (single PR Review with inline comments + summary + Check Run), `FixerAgent` (patch gen, sandbox test gate, 3-attempt cap, opens follow-up PR on separate branch).                                                                                         | Unit + integration tests (dedupe, line-mapping fallback, Fixer abort on failing tests, retry limit 3). **DEMO**: Open PR with vulnerable route -> inline comments appear -> verified auto-fix PR opens.            |
| **7. Dashboard UI (Uber-Inspired)**           | Design-token system (pure `#000`/`#FFF`, `#06C167` / `#E11900` / `#FFC043`, Inter, 16–24px cards, pill buttons, light/dark), GitHub OAuth, Home ("Where are your PRs?"), Repo Settings, Trip-Style Live Timeline (`Socket.io`), Diff Viewer + inline badges + one-click Fix PR, Analytics (`Recharts`), Playwright smoke tests.                           | Playwright UI smoke tests + API route tests. **DEMO**: Full responsive dashboard connected to live Mongo/Redis/Socket.io trace data.                                                                               |
| **8. Benchmarking, Load Test, Deploy & Docs** | Expand `/benchmarks` to 30–50 snippets/PRs; benchmark runner measuring detection rate, false-positive rate (with vs without sandbox verification), avg review time, fix success rate, token cost; Metrics dashboard page; `k6` webhook/queue load test; Render + Vercel configs; comprehensive `README.md` + 3 resume bullets from real measured numbers. | Full benchmark run + `k6` load test report + CI green. **DEMO**: Live deployed dashboard URL + measured benchmark report.                                                                                          |

---

## 7. Key Technical Risks & Mitigations

1. **Untrusted Code Execution Risk During Static Analysis**
   - _Risk_: Running repo-local ESLint configs (`.eslintrc.js` / `eslint.config.mjs`) or `npm install` on the host allows malicious PR code execution outside Docker.
   - _Mitigation_: Host `runESLint` strictly uses an isolated, ReviewMesh-controlled built-in flat config with `overrideConfigFile: true` (ignoring repo config scripts). Any code execution (tests, exploits, fix verification) runs exclusively inside the hardened `dockerode` sandbox.
2. **Windows Local Dev Environment Friction (`pnpm`, `docker`, `semgrep`)**
   - _Risk_: On this Windows host, `pnpm`, `docker`, and `semgrep` are currently missing from PATH; additionally, Semgrep CLI historically had limited native Windows support (requiring WSL2 or Docker on Windows).
   - _Mitigation_: Enable `pnpm` via `corepack`; install Docker Desktop (with WSL2 backend) for local Redis/Mongo/Sandbox; support running Semgrep either natively (via WSL2/Python) or inside a lightweight `returntocorp/semgrep` Docker container behind our `runSemgrep` tool abstraction so Windows local dev and Linux CI/Render behave identically.
3. **GitHub Diff Line-Mapping Drift**
   - _Risk_: GitHub's PR Review API rejects the entire review (`422 Unprocessable Entity`) if any inline comment references a line outside the PR's diff hunks.
   - _Mitigation_: Build a strict unified-diff parser in Phase 2 mapping `(file, line) -> validDiffLines Set`; `ReviewerAgent` validates every inline comment against the hunk map and automatically moves out-of-hunk findings into the PR summary body.
4. **LLM JSON Schema Failures & Token Overruns**
   - _Risk_: Large PRs or malformed LLM responses can crash pipelines or spike Gemini costs.
   - _Mitigation_: `DiffChunker` caps input per call; Gemini JSON mode + Zod validation auto-retries with error feedback; `BaseAgent` enforces hard step limits, timeouts, and shared token budgets.
5. **Cloud Deployment Constraint for Docker Sandbox (Render)**
   - _Risk_: Standard Render Web/Worker containers do not expose a Docker daemon socket (`/var/run/docker.sock`) for `dockerode`.
   - _Mitigation_: Abstract `SandboxRunner` behind an interface (`LocalDockerSandbox` using `dockerode` + optional `RemoteSandboxService` / VM worker running Docker engine over mTLS or SSH/HTTP, or fly.io/EC2 worker for Phase 8 production deployment) while preserving strict `dockerode` execution locally and in `docker-compose`. We will document this clearly in `docs/DEPLOYMENT.md` and `README.md`.

---

## 8. Environment Prerequisites & Credentials Checklist

### Local Tooling Needed on Your Machine

- **pnpm**: Missing from PATH (`corepack enable` or `npm i -g pnpm` — Node v22.16.0 and Corepack 0.32.0 are already installed).
- **Docker Desktop**: Required from **Phase 1** (`docker compose up` for Redis + MongoDB) and **Phase 5** (`dockerode` sandbox).
- **Semgrep**: Required from **Phase 4** (can run via Docker container or Python/WSL2).

### Credentials Needed (Placed in Root `.env`, Never Committed)

| Variable                                    | Needed Starting | Where to Obtain / Put                                                        |
| :------------------------------------------ | :-------------- | :--------------------------------------------------------------------------- |
| `GITHUB_APP_ID`                             | **Phase 1**     | GitHub App settings page -> `.env`                                           |
| `GITHUB_PRIVATE_KEY`                        | **Phase 1**     | Downloaded `.pem` key from GitHub App (base64 or single-line `\n`) -> `.env` |
| `GITHUB_WEBHOOK_SECRET`                     | **Phase 2**     | Secret configured in GitHub App Webhook settings -> `.env`                   |
| `GEMINI_API_KEY`                            | **Phase 3**     | Google AI Studio -> `.env`                                                   |
| `GITHUB_CLIENT_ID` & `GITHUB_CLIENT_SECRET` | **Phase 7**     | Same GitHub App -> OAuth credentials -> `.env`                               |
| `MONGODB_URI` & `REDIS_URL`                 | **Phase 1**     | Pre-configured in `.env.example` for local `docker-compose`                  |
