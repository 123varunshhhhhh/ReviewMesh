import { Link, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/lib/auth-store';
import { Button } from './ui/button';
import { authAPI } from '@/lib/api-client';
import { Moon, Sun, LogOut, Github, BarChart3, FileSearch, Settings, Home } from 'lucide-react';
import { useTheme } from '@/design-system/theme-provider';
import { cn } from '@/lib/utils';

const navigation = [
  { name: 'Home', href: '/', icon: Home },
  { name: 'Repositories', href: '/repos', icon: Github },
  { name: 'Findings', href: '/findings', icon: FileSearch },
  { name: 'Analytics', href: '/analytics', icon: BarChart3 },
];

export function NavShell({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { user, logout } = useAuthStore();
  const { theme, setTheme, resolvedTheme } = useTheme();

  const handleLogout = async () => {
    try {
      await authAPI.logout().catch(() => {
        // Ignore logout API errors - just clear local state
      });
    } finally {
      logout();
      window.location.href = '/';
    }
  };

  const toggleTheme = () => {
    setTheme(resolvedTheme === 'light' ? 'dark' : 'light');
  };

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-900">
      {/* Header */}
      <header className="sticky top-0 z-50 w-full border-b border-border dark:border-border-dark bg-white dark:bg-background-dark shadow-sm">
        <div className="container mx-auto flex h-16 items-center justify-between px-6">
          {/* Logo */}
          <Link to="/" className="flex items-center gap-3 hover:opacity-80 transition-opacity">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-white font-bold text-sm">
              RM
            </div>
            <span className="font-bold text-xl tracking-tight">ReviewMesh</span>
          </Link>

          {/* Navigation */}
          <nav className="hidden md:flex items-center gap-1">
            {navigation.map((item) => {
              const isActive = location.pathname === item.href;
              const Icon = item.icon;
              const requiresAuth = item.href !== '/';
              const isDisabled = requiresAuth && !user;

              return (
                <Link
                  key={item.name}
                  to={item.href}
                  className={cn(
                    'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors',
                    isDisabled && 'opacity-50 cursor-not-allowed pointer-events-none',
                    isActive && !isDisabled
                      ? 'bg-neutral-100 dark:bg-neutral-800 text-foreground'
                      : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-foreground',
                  )}
                  onClick={(e) => {
                    if (isDisabled) e.preventDefault();
                  }}
                >
                  <Icon className="h-4 w-4" />
                  {item.name}
                </Link>
              );
            })}
          </nav>

          {/* Actions */}
          <div className="flex items-center gap-3">
            {/* Theme toggle */}
            <Button variant="ghost" size="icon" onClick={toggleTheme}>
              {resolvedTheme === 'light' ? (
                <Moon className="h-5 w-5" />
              ) : (
                <Sun className="h-5 w-5" />
              )}
            </Button>

            {/* User menu */}
            {user && (
              <>
                <div className="hidden sm:flex items-center gap-3 border-l border-border dark:border-border-dark pl-3">
                  <img
                    src={user.avatarUrl || `https://github.com/${user.username}.png`}
                    alt={user.username}
                    className="h-8 w-8 rounded-full border border-border dark:border-border-dark"
                  />
                  <div className="hidden lg:block">
                    <div className="text-sm font-medium">{user.username}</div>
                    <div className="text-xs text-neutral-500">@{user.username}</div>
                  </div>
                </div>
                <Button 
                  variant="outline" 
                  size="sm" 
                  onClick={handleLogout}
                  className="gap-2"
                >
                  <LogOut className="h-4 w-4" />
                  <span className="hidden sm:inline">Sign Out</span>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="container mx-auto px-6 py-8">{children}</main>

      {/* Footer */}
      <footer className="border-t border-border dark:border-border-dark bg-white dark:bg-background-dark py-6 mt-16">
        <div className="container mx-auto px-6 flex flex-col md:flex-row items-center justify-between gap-4 text-sm text-neutral-500">
          <div>
            © 2024 ReviewMesh. Multi-agent code review powered by Gemini AI.
          </div>
          <div className="flex items-center gap-6">
            <a
              href="https://github.com/123varunshhhhhh/ReviewMesh"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-foreground transition-colors flex items-center gap-2"
            >
              <Github className="h-4 w-4" />
              GitHub
            </a>
            <Link to="/analytics" className="hover:text-foreground transition-colors">
              Docs
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
