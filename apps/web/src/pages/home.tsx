import { Link } from 'react-router-dom';
import { useAuthStore } from '@/lib/auth-store';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Github, Shield, Zap, Eye, GitBranch } from 'lucide-react';
import { authAPI } from '@/lib/api-client';

export function HomePage() {
  const { isAuthenticated, user } = useAuthStore();

  if (isAuthenticated && user) {
    return (
      <div className="max-w-4xl mx-auto space-y-8">
        {/* Welcome header */}
        <div className="text-center space-y-4">
          <h1 className="text-4xl font-bold tracking-tight">Welcome back, {user.username}!</h1>
          <p className="text-lg text-neutral-600 dark:text-neutral-400">
            Where are your PRs today?
          </p>
        </div>

        {/* Quick actions */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Link to="/repos">
            <Card className="hover:shadow-card-hover transition-shadow cursor-pointer">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Github className="h-5 w-5 text-primary" />
                  My Repositories
                </CardTitle>
                <CardDescription>View and manage your installed repositories</CardDescription>
              </CardHeader>
            </Card>
          </Link>

          <Link to="/findings">
            <Card className="hover:shadow-card-hover transition-shadow cursor-pointer">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="h-5 w-5 text-danger" />
                  Recent Findings
                </CardTitle>
                <CardDescription>Browse security and quality findings</CardDescription>
              </CardHeader>
            </Card>
          </Link>

          <Link to="/analytics">
            <Card className="hover:shadow-card-hover transition-shadow cursor-pointer">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Zap className="h-5 w-5 text-warning" />
                  Analytics
                </CardTitle>
                <CardDescription>Review detection rates and performance</CardDescription>
              </CardHeader>
            </Card>
          </Link>

          <Card className="bg-neutral-50 dark:bg-neutral-900 border-dashed">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-neutral-500">
                <GitBranch className="h-5 w-5" />
                Install App
              </CardTitle>
              <CardDescription>Add ReviewMesh to more repositories</CardDescription>
            </CardHeader>
          </Card>
        </div>
      </div>
    );
  }

  // Not authenticated - Landing page
  return (
    <div className="max-w-6xl mx-auto space-y-16">
      {/* Hero */}
      <div className="text-center space-y-6 py-12">
        <h1 className="text-5xl md:text-6xl font-bold tracking-tight">
          Multi-Agent Code Review
        </h1>
        <p className="text-xl text-neutral-600 dark:text-neutral-400 max-w-2xl mx-auto">
          Automated security analysis, exploit verification, and AI-powered fixes for your Pull Requests.
          Powered by Gemini and Docker sandboxed testing.
        </p>
        <div className="flex items-center justify-center gap-4 pt-4">
          <Button size="lg" pill onClick={() => (window.location.href = authAPI.getGitHubAuthUrl())}>
            <Github className="mr-2 h-5 w-5" />
            Sign in with GitHub
          </Button>
          <Button
            variant="outline"
            size="lg"
            pill
            onClick={() =>
              window.open('https://github.com/123varunshhhhhh/ReviewMesh', '_blank', 'noopener,noreferrer')
            }
          >
            View on GitHub
          </Button>
        </div>
      </div>

      {/* Features */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card>
          <CardHeader>
            <Shield className="h-10 w-10 text-primary mb-2" />
            <CardTitle>Security First</CardTitle>
            <CardDescription>
              SecurityAgent detects SQL injection, XSS, command injection, and 50+ vulnerability patterns using Semgrep + LLM.
            </CardDescription>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader>
            <Eye className="h-10 w-10 text-warning mb-2" />
            <CardTitle>Exploit Verification</CardTitle>
            <CardDescription>
              TestAgent writes and runs exploit proofs in Docker sandbox to verify vulnerabilities aren't false positives.
            </CardDescription>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader>
            <Zap className="h-10 w-10 text-danger mb-2" />
            <CardTitle>Auto-Fix</CardTitle>
            <CardDescription>
              FixerAgent generates minimal patches, verifies in sandbox, and creates fix PRs automatically.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>

      {/* How it works */}
      <div className="space-y-6">
        <h2 className="text-3xl font-bold text-center">How ReviewMesh Works</h2>
        <div className="space-y-4 max-w-3xl mx-auto">
          <Card>
            <CardContent className="pt-6">
              <div className="flex items-start gap-4">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-white font-bold text-sm flex-shrink-0">
                  1
                </div>
                <div>
                  <h3 className="font-semibold mb-1">Open a Pull Request</h3>
                  <p className="text-sm text-neutral-600 dark:text-neutral-400">
                    ReviewMesh automatically triggers when you open or update a PR on GitHub.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <div className="flex items-start gap-4">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-white font-bold text-sm flex-shrink-0">
                  2
                </div>
                <div>
                  <h3 className="font-semibold mb-1">Multi-Agent Analysis</h3>
                  <p className="text-sm text-neutral-600 dark:text-neutral-400">
                    Security, Performance, Style, and Test agents analyze your code in parallel using Gemini AI + static analysis.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <div className="flex items-start gap-4">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-white font-bold text-sm flex-shrink-0">
                  3
                </div>
                <div>
                  <h3 className="font-semibold mb-1">Get Inline Review Comments</h3>
                  <p className="text-sm text-neutral-600 dark:text-neutral-400">
                    ReviewerAgent posts structured findings as GitHub PR review comments with severity badges and suggested fixes.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
