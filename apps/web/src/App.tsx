import { Link, Outlet, Route, Routes } from 'react-router-dom';
import { lazy, Suspense, useEffect } from 'react';
import { GitFork } from 'lucide-react';
import { useAuthStore } from './lib/auth-store';
import { authAPI } from './lib/api-client';
import { NavShell } from './components/nav-shell';
import { buttonVariants } from './components/ui/button';
import { HomePage } from './pages/home';
import { ReposPage } from './pages/repos';
import { RunsPage } from './pages/runs';
import { ReviewDetailPage } from './pages/review-detail';
import { FindingsPage } from './pages/findings';

import { AuthCallbackPage } from './pages/auth-callback';

const AnalyticsPage = lazy(() =>
  import('./pages/analytics').then(({ AnalyticsPage }) => ({ default: AnalyticsPage })),
);

function RequireSignIn() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  if (isAuthenticated) return <Outlet />;

  const signInUrl = authAPI.getGitHubAuthUrl();
  return (
    <section className="space-y-5 py-12 text-center">
      <h1 className="text-3xl font-bold">Sign in to ReviewMesh</h1>
      <p>Connect your GitHub account to open your review workspace.</p>
      {signInUrl ? (
        <a href={signInUrl} className={buttonVariants()}>
          <GitFork size={18} /> Sign in with GitHub
        </a>
      ) : (
        <p role="status">GitHub sign-in is unavailable. Configure the OAuth client to connect.</p>
      )}
    </section>
  );
}

export default function App() {
  const { setUser, setLoading, isLoading, token } = useAuthStore();

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }

    let active = true;
    authAPI
      .me()
      .then(({ user }) => {
        if (active) setUser(user);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [setUser, setLoading, token]);

  return (
    <Routes>
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      <Route
        element={
          <NavShell>{isLoading ? <p role="status">Loading workspace…</p> : <Outlet />}</NavShell>
        }
      >
        <Route index element={<HomePage />} />
        <Route element={<RequireSignIn />}>
          <Route path="repos" element={<ReposPage />} />
          <Route path="runs" element={<RunsPage />} />
          <Route path="runs/:runId" element={<ReviewDetailPage />} />
          <Route path="findings" element={<FindingsPage />} />
          <Route
            path="analytics"
            element={
              <Suspense fallback={<p role="status">Loading analytics…</p>}>
                <AnalyticsPage />
              </Suspense>
            }
          />
        </Route>
        <Route
          path="*"
          element={
            <section className="space-y-4">
              <h1 className="text-3xl">Page not found</h1>
              <Link to="/" className={buttonVariants()}>
                Go home
              </Link>
            </section>
          }
        />
      </Route>
    </Routes>
  );
}
