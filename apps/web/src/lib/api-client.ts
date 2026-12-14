import type { Severity } from '@reviewmesh/shared';
import { useAuthStore } from './auth-store';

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

  const response = await fetch(url, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options?.headers,
    },
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: response.statusText }));
    throw new APIError(response.status, error.message || 'Request failed');
  }

  return response.json();
}

// Auth API
export const authAPI = {
  me: () => fetchAPI<{ user: GitHubUser }>('/auth/session'),
  logout: () => fetchAPI<void>('/auth/logout', { method: 'POST' }),
  githubLogin: (code: string) =>
    fetchAPI<{ token: string; user: GitHubUser }>('/auth/github', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  getGitHubAuthUrl: () => {
    const clientId = import.meta.env.VITE_GITHUB_CLIENT_ID;
    const redirectUri = import.meta.env.VITE_GITHUB_REDIRECT_URI || 'http://localhost:5173/auth/callback';
    
    if (!clientId) {
      console.error('VITE_GITHUB_CLIENT_ID not set in environment');
      return '#';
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
  list: (params?: { repoId?: string; status?: string; limit?: number }) => {
    const query = new URLSearchParams();
    if (params?.repoId) query.set('repoId', params.repoId);
    if (params?.status) query.set('status', params.status);
    if (params?.limit) query.set('limit', params.limit.toString());
    return fetchAPI<{ runs: ReviewRun[]; total: number }>(`/runs?${query}`);
  },
  get: (runId: string) => fetchAPI<{ run: ReviewRunDetail }>(`/runs/${runId}`),
  retry: (runId: string) => fetchAPI<{ success: boolean }>(`/runs/${runId}/retry`, { method: 'POST' }),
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
  }) => {
    const query = new URLSearchParams();
    if (params?.repoId) query.set('repoId', params.repoId);
    if (params?.severity) query.set('severity', params.severity);
    if (params?.agent) query.set('agent', params.agent);
    if (params?.verified !== undefined) query.set('verified', params.verified.toString());
    if (params?.limit) query.set('limit', params.limit.toString());
    return fetchAPI<{ findings: Finding[]; total: number }>(`/findings?${query}`);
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
  stats?: {
    totalRuns: number;
    lastRunAt?: string;
    avgDurationMs?: number;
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
  repositoryId: string;
  prNumber: number;
  prTitle?: string;
  prAuthor?: string;
  headSha: string;
  status: 'queued' | 'reviewing' | 'completed' | 'failed' | 'partial';
  summary?: string;
  severityCounts?: Record<Severity, number>;
  totalTokens?: number;
  durationMs?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewRunDetail extends ReviewRun {
  plan?: {
    summary: string;
    riskLevel: 'high' | 'medium' | 'low';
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
  verified?: boolean;
  exploitOutput?: string;
  diffPosition?: number;
}

export interface AgentStep {
  id: string;
  runId: string;
  agent: string;
  stepNumber: number;
  actionType: string;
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
