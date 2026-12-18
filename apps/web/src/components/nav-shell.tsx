import { Link, NavLink } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  FileSearch,
  GitFork,
  Home,
  LogOut,
  Moon,
  Network,
  Sun,
} from 'lucide-react';
import { useAuthStore } from '@/lib/auth-store';
import { authAPI } from '@/lib/api-client';
import { useTheme } from '@/design-system/theme-provider';
import { Button } from './ui/button';

const navigation = [
  { name: 'Home', href: '/', icon: Home },
  { name: 'Repositories', href: '/repos', icon: GitFork },
  { name: 'Runs', href: '/runs', icon: Activity },
  { name: 'Findings', href: '/findings', icon: FileSearch },
  { name: 'Analytics', href: '/analytics', icon: BarChart3 },
];

export function NavShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuthStore();
  const { setTheme, resolvedTheme } = useTheme();

  const handleLogout = async () => {
    try {
      await authAPI.logout();
    } catch {
      // Clear the local session even when the API is unreachable.
    } finally {
      logout();
      window.location.assign('/');
    }
  };

  return (
    <div className="mesh-shell">
      <header className="mesh-header">
        <div className="mesh-header-inner">
          <Link to="/" className="mesh-brand">
            <span>
              <Network size={20} aria-hidden="true" />
            </span>
            ReviewMesh
          </Link>
          <nav className="mesh-nav" aria-label="Main navigation">
            {navigation.map(({ name, href, icon: Icon }) => (
              <NavLink key={href} to={href} end={href === '/'}>
                <Icon size={16} aria-hidden="true" />
                {name}
              </NavLink>
            ))}
          </nav>
          <div className="mesh-actions">
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Switch to ${resolvedTheme === 'light' ? 'dark' : 'light'} theme`}
              onClick={() => {
                setTheme(resolvedTheme === 'light' ? 'dark' : 'light');
              }}
            >
              {resolvedTheme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
            </Button>
            {user && (
              <>
                <span className="hidden xl:inline text-sm">{user.username}</span>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Sign out"
                  onClick={() => {
                    void handleLogout();
                  }}
                >
                  <LogOut size={17} />
                </Button>
              </>
            )}
          </div>
        </div>
      </header>
      <main className="mesh-main">{children}</main>
      <footer className="mesh-footer">
        <span>ReviewMesh</span>
        <a href="https://github.com/123varunshhhhhh/ReviewMesh">
          <GitFork size={16} aria-hidden="true" /> Project on GitHub
        </a>
      </footer>
    </div>
  );
}
