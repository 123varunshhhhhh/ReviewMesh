import { useEffect } from 'react';
import { Routes, Route } from 'react-router-dom';
import { useAuthStore } from './lib/auth-store';
import { authAPI } from './lib/api-client';
import { NavShell } from './components/nav-shell';
import { Button } from './components/ui/button';
import { HomePage } from './pages/home';
import { ReposPage } from './pages/repos';
import { ReviewDetailPage } from './pages/review-detail';
import { FindingsPage } from './pages/findings';
import { AnalyticsPage } from './pages/analytics';
import { AuthCallbackPage } from './pages/auth-callback';
import { Github } from 'lucide-react';

function App() {
  const { setUser, setLoading, isAuthenticated, isLoading, token } = useAuthStore();

  useEffect(() => {
    // Only check auth if we have a token
    if (!token) {
      setLoading(false);
      return;
    }

    // Check authentication status on mount
    authAPI
      .me()
      .then((data) => setUser(data.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, [setUser, setLoading, token]);

  // Show loading spinner while checking auth
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-4">
          <div className="animate-spin h-12 w-12 border-4 border-primary border-t-transparent rounded-full mx-auto"></div>
          <p className="text-lg text-neutral-600">Loading ReviewMesh...</p>
        </div>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      <Route
        path="/*"
        element={
          <NavShell>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route
                path="/repos"
                element={
                  isAuthenticated ? (
                    <ReposPage />
                  ) : (
                    <div className="text-center py-16 space-y-4">
                      <p className="text-xl text-neutral-600">Please sign in to view repositories</p>
                      <Button onClick={() => (window.location.href = authAPI.getGitHubAuthUrl())}>
                        Sign in with GitHub
                      </Button>
                    </div>
                  )
                }
              />
              <Route
                path="/runs/:runId"
                element={
                  isAuthenticated ? (
                    <ReviewDetailPage />
                  ) : (
                    <div className="text-center py-16 space-y-4">
                      <p className="text-xl text-neutral-600">Please sign in to view review details</p>
                      <Button onClick={() => (window.location.href = authAPI.getGitHubAuthUrl())}>
                        Sign in with GitHub
                      </Button>
                    </div>
                  )
                }
              />
              <Route
                path="/findings"
                element={
                  isAuthenticated ? (
                    <FindingsPage />
                  ) : (
                    <div className="text-center py-16 space-y-4">
                      <p className="text-xl text-neutral-600">Please sign in to view findings</p>
                      <Button onClick={() => (window.location.href = authAPI.getGitHubAuthUrl())}>
                        Sign in with GitHub
                      </Button>
                    </div>
                  )
                }
              />
              <Route
                path="/analytics"
                element={
                  isAuthenticated ? (
                    <AnalyticsPage />
                  ) : (
                    <div className="text-center py-16 space-y-4">
                      <p className="text-xl text-neutral-600">Please sign in to view analytics</p>
                      <Button onClick={() => (window.location.href = authAPI.getGitHubAuthUrl())}>
                        Sign in with GitHub
                      </Button>
                    </div>
                  )
                }
              />
            </Routes>
          </NavShell>
        }
      />
    </Routes>
  );
}

export default App;
