import { useQuery } from '@tanstack/react-query';
import { findingsAPI } from '@/lib/api-client';
import { Card, CardContent } from '@/components/ui/card';
import { SeverityChip } from '@/design-system/severity-chip';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/empty-state';
import { FileSearch } from 'lucide-react';

export function FindingsPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['findings'],
    queryFn: () => findingsAPI.list({ limit: 100 }),
  });

  if (isLoading) {
    return <div className="text-center py-16">Loading findings...</div>;
  }

  if (error && !data) return <p role="alert">Could not load findings. {error.message}</p>;

  const findings = data?.findings || [];

  if (findings.length === 0) {
    return (
      <EmptyState
        icon={<FileSearch className="h-16 w-16" />}
        title="No findings yet"
        description="Findings will appear here after reviewing your first PR"
      />
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div>
        <h1 className="text-3xl font-bold">Findings</h1>
        <p className="text-neutral-600 dark:text-neutral-400 mt-2">
          Cross-repository view of security and quality findings
        </p>
      </div>

      <div className="space-y-3">
        {findings.map((finding) => (
          <Card key={finding.id}>
            <CardContent className="pt-6">
              <div className="flex items-start gap-4">
                <SeverityChip severity={finding.severity} />
                <div className="flex-1">
                  <div className="flex items-start justify-between mb-2">
                    <div>
                      <p className="font-medium">{finding.message}</p>
                      <p className="text-sm text-neutral-500 mt-1">
                        {finding.file}:{finding.line} • {finding.agent} • {finding.category}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {finding.verified && <Badge variant="success">✅ Verified</Badge>}
                      <Badge variant="outline">{Math.round(finding.confidence * 100)}%</Badge>
                    </div>
                  </div>
                  {finding.evidence && (
                    <pre className="text-xs bg-neutral-100 dark:bg-neutral-900 p-3 rounded mt-2 overflow-x-auto">
                      {finding.evidence.slice(0, 200)}
                      {finding.evidence.length > 200 && '...'}
                    </pre>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
