import { useQuery } from '@tanstack/react-query';
import { reposAPI } from '@/lib/api-client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/empty-state';
import { Github, Clock } from 'lucide-react';
import { formatDate, formatDuration } from '@/lib/utils';
import { Link } from 'react-router-dom';

export function ReposPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['repositories'],
    queryFn: () => reposAPI.list(),
  });

  if (isLoading) {
    return <div className="text-center py-16">Loading repositories...</div>;
  }

  const repos = data?.repositories || [];

  if (repos.length === 0) {
    const appSlug = import.meta.env.VITE_GITHUB_APP_SLUG || 'reviewmesh-dev-varun';
    const installUrl = `https://github.com/apps/${appSlug}/installations/new`;
    
    return (
      <EmptyState
        icon={<Github className="h-16 w-16" />}
        title="No repositories found"
        description="Install the ReviewMesh GitHub App on your repositories to get started"
        actionLabel="Install GitHub App"
        onAction={() => window.open(installUrl, '_blank')}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Repositories</h1>
        <p className="text-neutral-600 dark:text-neutral-400 mt-2">
          Manage your installed repositories and review settings
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {repos.map((repo) => (
          <Card key={repo.id} className="hover:shadow-card-hover transition-shadow">
            <CardHeader>
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2">
                  <Github className="h-5 w-5 text-neutral-500" />
                  <CardTitle className="text-lg">{repo.name}</CardTitle>
                </div>
                <Badge variant="outline">{repo.defaultBranch}</Badge>
              </div>
              <CardDescription className="font-mono text-xs">{repo.fullName}</CardDescription>
            </CardHeader>
            <CardContent>
              {repo.stats && (
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-neutral-600 dark:text-neutral-400">Total reviews:</span>
                    <span className="font-medium">{repo.stats.totalRuns}</span>
                  </div>
                  {repo.stats.lastRunAt && (
                    <div className="flex justify-between">
                      <span className="text-neutral-600 dark:text-neutral-400">Last review:</span>
                      <span className="font-medium">{formatDate(repo.stats.lastRunAt)}</span>
                    </div>
                  )}
                  {repo.stats.avgDurationMs && (
                    <div className="flex justify-between">
                      <span className="text-neutral-600 dark:text-neutral-400">Avg duration:</span>
                      <span className="font-medium">{formatDuration(repo.stats.avgDurationMs)}</span>
                    </div>
                  )}
                </div>
              )}
              <div className="mt-4 pt-4 border-t border-border dark:border-border-dark">
                <div className="flex flex-wrap gap-2">
                  {repo.settings.enabledAgents.map((agent) => (
                    <Badge key={agent} variant="outline" className="text-xs">
                      {agent}
                    </Badge>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
