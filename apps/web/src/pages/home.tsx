import { Link } from 'react-router-dom';
import { ArrowRight, Braces, GitPullRequest, GitFork, ListChecks, ScanLine } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { useAuthStore } from '@/lib/auth-store';
import { authAPI } from '@/lib/api-client';

const stages = [
  {
    icon: GitPullRequest,
    name: 'Open a pull request',
    detail: 'GitHub sends the changes to ReviewMesh.',
  },
  {
    icon: ScanLine,
    name: 'Run specialist reviews',
    detail: 'Security, performance, and style agents examine the diff.',
  },
  {
    icon: ListChecks,
    name: 'Triage findings',
    detail: 'Inspect the evidence and suggested changes in one place.',
  },
];

const workspace = [
  { to: '/repos', name: 'Repositories', detail: 'Manage monitored repositories.', icon: GitFork },
  {
    to: '/runs',
    name: 'Review runs',
    detail: 'Follow pull requests through review.',
    icon: GitPullRequest,
  },
  {
    to: '/findings',
    name: 'Findings',
    detail: 'Inspect findings and suggested changes.',
    icon: ListChecks,
  },
  {
    to: '/analytics',
    name: 'Analytics',
    detail: 'Track review volume, latency, and cost.',
    icon: ScanLine,
  },
];

export function HomePage() {
  const { user } = useAuthStore();
  const signInUrl = authAPI.getGitHubAuthUrl();

  return (
    <div className="space-y-8">
      <section className="mesh-hero">
        <div className="mesh-intro">
          <p className="mesh-kicker">
            <Braces size={16} /> Pull request review
          </p>
          <h1>
            {user ? (
              'Review workspace'
            ) : (
              <>
                See what changed.
                <br />
                Know what needs a look.
              </>
            )}
          </h1>
          <p>
            {user
              ? 'Track pull requests, inspect findings, and follow each agent’s work.'
              : 'ReviewMesh brings security, performance, and style findings from GitHub pull requests into one review workspace.'}
          </p>
          {user ? (
            <Link className={buttonVariants({ className: 'mesh-cta' })} to="/runs">
              View review runs <ArrowRight size={17} />
            </Link>
          ) : signInUrl ? (
            <a className={buttonVariants({ className: 'mesh-cta' })} href={signInUrl}>
              <GitFork size={18} /> Sign in with GitHub <ArrowRight size={17} />
            </a>
          ) : (
            <p role="status">
              GitHub sign-in is unavailable. Configure the OAuth client to connect.
            </p>
          )}
        </div>
        <section className="mesh-flow" aria-labelledby="flow-heading">
          <h2 id="flow-heading">Review workflow</h2>
          <ol>
            {stages.map(({ icon: Icon, name, detail }) => (
              <li key={name}>
                <span className="mesh-node">
                  <Icon size={20} aria-hidden="true" />
                </span>
                <div>
                  <h3>{name}</h3>
                  <p>{detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </section>
      {user && (
        <div className="mesh-shortcuts">
          {workspace.map(({ to, name, detail, icon: Icon }) => (
            <Link className="mesh-shortcut" to={to} key={to}>
              <Icon size={22} aria-hidden="true" />
              <div>
                <h2>{name}</h2>
                <p>{detail}</p>
              </div>
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
