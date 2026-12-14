import { useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuthStore } from './lib/auth-store';
import { authAPI } from './lib/api-client';
import { NavShell } from './components/nav-shell';
import { HomePage } from './pages/home';
import { ReposPage } from './pages/repos';
import { ReviewDetailPage } from './pages/review-detail';
import { FindingsPage } from './pages/findings';
import { AnalyticsPage } from './pages/analytics';
import { AuthCallbackPage } from './pages/auth-callback';

function App() {
  const { setUser, setLoading, isAuthenticated } = useAuthStore();

  useEffect(() => {
    // Check authentication status on mount
    authAPI
      .me()
      .then((data) => setUser(data.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, [setUser, setLoading]);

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
                element={isAuthenticated ? <ReposPage /> : <Navigate to="/" replace />}
              />
              <Route
                path="/runs/:runId"
                element={isAuthenticated ? <ReviewDetailPage /> : <Navigate to="/" replace />}
              />
              <Route
                path="/findings"
                element={isAuthenticated ? <FindingsPage /> : <Navigate to="/" replace />}
              />
              <Route
                path="/analytics"
                element={isAuthenticated ? <AnalyticsPage /> : <Navigate to="/" replace />}
              />
            </Routes>
          </NavShell>
        }
      />
    </Routes>
  );
}

export default App;
