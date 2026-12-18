import type { GitHubPublication, Severity } from '@reviewmesh/shared';
import { useAuthStore } from './auth-store.js';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

class APIError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'APIError';
  }
}

async function fetchAPI<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const url = `${API_BASE}${endpoint}`;
  const token = useAuthStore.getState().token;

  const headers = new Headers(options?.headers);
  if (options?.body && !headers.has('Content-Type'))
    headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(url, {
    ...options,
    credentials: 'include',
    headers,
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      message?: string;
      error?: string;
    } | null;
    throw new APIError(
      response.status,
      body?.message || body?.error || response.statusText || 'Request failed',
    );
  }

  return (await response.json()) as T;
}

// Auth API
export const authAPI = {
  me: () => fetchAPI<{ user: GitHubUser }>('/auth/session'),
  logout: () => fetchAPI<{ success: boolean }>('/auth/logout', { method: 'POST' }),
  githubLogin: (code: string) =>
    fetchAPI<{ token: string; user: GitHubUser }>('/auth/github', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  getGitHubAuthUrl: () => {
    const clientId = import.meta.env.VITE_GITHUB_CLIENT_ID;
    const redirectUri =
      import.meta.env.VITE_GITHUB_REDIRECT_URI || 'http://localhost:5173/auth/callback';

    if (!clientId) {
      return null;
    }

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'read:user user:email',
    });

    return `https://github.com/login/oauth/authorize?${params.toString()}`;
  },
};

// Repositories API
export const reposAPI = {
  list: () => fetchAPI<{ repositories: Repository[] }>('/repos'),
  get: (repoId: string) => fetchAPI<{ repository: Repository }>(`/repos/${repoId}`),
  updateSettings: (repoId: string, settings: Partial<RepositorySettings>) =>
    fetchAPI<{ repository: Repository }>(`/repos/${repoId}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(settings),
    }),
};

// Runs API
export const runsAPI = {
  list: (params?: { repoId?: string; status?: string; limit?: number; offset?: number }) => {
    const query = new URLSearchParams();
    if (params?.repoId) query.set('repositoryId', params.repoId);
    if (params?.status) query.set('status', params.status);
    if (params?.limit) query.set('limit', params.limit.toString());
    if (params?.offset) query.set('offset', params.offset.toString());
    return fetchAPI<{ runs: ReviewRun[]; total: number }>(`/runs?${query.toString()}`);
  },
  get: async (runId: string): Promise<ReviewRunDetail> => {
    const { run, findings, steps } = await fetchAPI<{
      run: Omit<ReviewRunDetail, 'findings' | 'steps'>;
      findings: Finding[];
      steps: AgentStep[];
    }>(`/runs/${runId}`);
    return { ...run, findings, steps };
  },
  retry: (runId: string) =>
    fetchAPI<{ success: boolean }>(`/runs/${runId}/retry`, { method: 'POST' }),
  fix: (runId: string) => fetchAPI<{ success: boolean }>(`/runs/${runId}/fix`, { method: 'POST' }),
};

// Findings API
export const findingsAPI = {
  list: (params?: {
    repoId?: string;
    severity?: Severity;
    agent?: string;
    verified?: boolean;
    limit?: number;
    offset?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.repoId) query.set('repositoryId', params.repoId);
    if (params?.severity) query.set('severity', params.severity);
    if (params?.agent) query.set('agent', params.agent);
    if (params?.verified !== undefined) query.set('verified', params.verified.toString());
    if (params?.limit) query.set('limit', params.limit.toString());
    if (params?.offset) query.set('offset', params.offset.toString());
    return fetchAPI<{ findings: FindingListItem[]; total: number }>(
      `/findings?${query.toString()}`,
    );
  },
};

// Analytics API
export const analyticsAPI = {
  overview: () => fetchAPI<AnalyticsOverview>('/analytics'),
};

// Types (extend as needed from @reviewmesh/shared)
export interface GitHubUser {
  id: string;
  githubId: number;
  username: string;
  email?: string;
  avatarUrl?: string;
}

export interface Repository {
  id: string;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  settings: RepositorySettings;
  createdAt: string;
  updatedAt: string;
  stats?: {
    totalRuns: number;
    lastRunAt?: string;
    lastRunStatus?: string;
    avgDurationMs?: number;
    totalTokens?: number;
    totalCost?: number;
    findingCounts: Record<Severity, number>;
    totalFindings: number;
  };
}

export interface RepositorySettings {
  enabledAgents: string[];
  severityThreshold: Severity;
  autoFixEnabled: boolean;
  maxFixAttempts: number;
}

export interface ReviewRun {
  id: string;
  traceId: string;
  repository?: {
    id: string;
    owner: string;
    name: string;
    fullName: string;
  };
  prNumber: number;
  prTitle?: string;
  prAuthor?: string;
  headSha: string;
  status: 'queued' | 'reviewing' | 'completed' | 'failed' | 'partial';
  summary?: string;
  severityCounts?: Record<Severity, number>;
  totalTokens?: number;
  estimatedCostUsd?: number;
  durationMs?: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewRunDetail extends ReviewRun {
  githubReviewId?: number;
  githubCheckRunId?: number;
  githubPublication?: Omit<GitHubPublication, 'postedAt'> & { postedAt?: string };
  fixPrNumber?: number;
  fixPrUrl?: string;
  pullRequest?: { title: string; url: string; baseBranch: string; headBranch: string } | null;
  plan?: {
    summary: string;
    riskLevel: 'high' | 'medium' | 'low';
    skipReason?: string;
    tasks: Array<{
      agent: string;
      files: string[];
      priority: 'high' | 'medium' | 'low';
      rationale: string;
    }>;
  };
  findings: Finding[];
  steps: AgentStep[];
  diffSummary?: {
    totalFiles: number;
    totalAdditions: number;
    totalDeletions: number;
    files?: Array<{
      filename: string;
      status: string;
      additions: number;
      deletions: number;
      hunkCount: number;
    }>;
  };
}

export interface Finding {
  id: string;
  runId: string;
  agent: string;
  file: string;
  line: number;
  endLine?: number;
  severity: Severity;
  category: string;
  message: string;
  confidence: number;
  evidence: string;
  suggestedFix?: string;
  ruleId?: string;
  postedToGitHub?: boolean;
  fixStatus?: string;
  verified?: boolean;
  exploitOutput?: string;
  diffPosition?: number;
}

export interface FindingListItem extends Omit<Finding, 'runId'> {
  repository: NonNullable<ReviewRun['repository']> | null;
  run: { id: string; prNumber: number; status: ReviewRun['status'] } | null;
  createdAt: string;
}

export interface AgentStep {
  id: string;
  runId: string;
  agent: string;
  stepNumber: number;
  actionType: 'plan' | 'tool_call' | 'llm_call' | 'verify' | 'fix' | 'aggregate';
  toolName?: string;
  status: 'running' | 'completed' | 'failed' | 'skipped';
  inputSummary?: string;
  outputSummary?: string;
  tokensUsed: number;
  durationMs?: number;
  error?: string;
  createdAt: string;
}

export interface AnalyticsOverview {
  totalReviews: number;
  totalFindings: number;
  verifiedFindings: number;
  fixedFindings?: number;
  avgReviewDuration: number;
  avgTokensPerReview: number;
  findingsBySeverity: Record<Severity, number>;
  findingsByAgent: Record<string, number>;
  reviewsByStatus: Record<string, number>;
  timeSeriesData: Array<{
    date: string;
    reviews: number;
    findings: number;
  }>;
}
