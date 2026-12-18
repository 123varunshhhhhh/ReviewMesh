import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '@/lib/auth-store';
import { authAPI } from '@/lib/api-client';

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { setAuth } = useAuthStore();
  const [error, setError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    // Prevent duplicate processing
    if (isProcessing) return;

    const code = searchParams.get('code');

    if (!code) {
      setError('No authorization code received');
      setTimeout(() => {
        navigate('/');
      }, 2000);
      return;
    }

    setIsProcessing(true);

    // Exchange code for token
    authAPI
      .githubLogin(code)
      .then((data) => {
        setAuth(data.user, data.token);
        // Redirect to home immediately (no flash of success message)
        navigate('/', { replace: true });
      })
      .catch(async (err: unknown) => {
        console.error('Auth callback failed:', err);

        // Wait a tiny bit to allow other parallel requests to complete
        await new Promise((resolve) => setTimeout(resolve, 100));

        // Check if already authenticated (might have succeeded in a parallel request)
        const token = useAuthStore.getState().token;
        if (token) {
          // Already logged in, silently redirect without showing error
          console.log('Already authenticated, redirecting...');
          navigate('/', { replace: true });
          return;
        }

        // Only show error if truly not authenticated after 100ms delay
        setError('Authentication failed. Please try again.');
        setTimeout(() => {
          navigate('/');
        }, 3000);
      });
  }, [searchParams, setAuth, navigate, isProcessing]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="text-center space-y-4">
        {!error ? (
          <>
            <div className="animate-spin h-12 w-12 border-4 border-primary border-t-transparent rounded-full mx-auto"></div>
            <p className="text-lg text-neutral-600">Signing you in...</p>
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
