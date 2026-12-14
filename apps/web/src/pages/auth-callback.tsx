import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/lib/auth-store';
import { authAPI } from '@/lib/api-client';

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const { setUser } = useAuthStore();

  useEffect(() => {
    // OAuth callback - refresh user session
    authAPI
      .me()
      .then((data) => {
        setUser(data.user);
        navigate('/repos');
      })
      .catch((error) => {
        console.error('Auth callback failed:', error);
        navigate('/');
      });
  }, [setUser, navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="text-center space-y-4">
        <div className="animate-spin h-12 w-12 border-4 border-primary border-t-transparent rounded-full mx-auto"></div>
        <p className="text-lg text-neutral-600">Completing sign-in...</p>
      </div>
    </div>
  );
}
