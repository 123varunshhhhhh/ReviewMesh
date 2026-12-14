import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '@/lib/auth-store';
import { authAPI } from '@/lib/api-client';

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { setAuth } = useAuthStore();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const code = searchParams.get('code');

    if (!code) {
      setError('No authorization code received');
      setTimeout(() => navigate('/'), 2000);
      return;
    }

    // Exchange code for token
    authAPI
      .githubLogin(code)
      .then((data) => {
        setAuth(data.user, data.token);
        navigate('/repos');
      })
      .catch((err) => {
        console.error('Auth callback failed:', err);
        setError('Authentication failed. Please try again.');
        setTimeout(() => navigate('/'), 2000);
      });
  }, [setAuth, navigate, searchParams]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="text-center space-y-4">
        {!error ? (
          <>
            <div className="animate-spin h-12 w-12 border-4 border-primary border-t-transparent rounded-full mx-auto"></div>
            <p className="text-lg text-neutral-600">Completing sign-in...</p>
          </>
        ) : (
          <>
            <div className="text-red-500 text-6xl">✕</div>
            <p className="text-lg text-red-600">{error}</p>
            <p className="text-sm text-neutral-500">Redirecting...</p>
          </>
        )}
      </div>
    </div>
  );
}
