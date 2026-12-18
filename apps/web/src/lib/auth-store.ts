import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface GitHubUser {
  id: string;
  githubId: number;
  username: string;
  email?: string;
  avatarUrl?: string;
}

interface AuthState {
  user: GitHubUser | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  setUser: (user: GitHubUser | null) => void;
  setToken: (token: string | null) => void;
  setAuth: (user: GitHubUser, token: string) => void;
  setLoading: (loading: boolean) => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      token: null,
      isAuthenticated: false,
      isLoading: true,
      setUser: (user) => {
        set({ user, isAuthenticated: !!user, isLoading: false });
      },
      setToken: (token) => {
        set({ token });
      },
      setAuth: (user, token) => {
        set({ user, token, isAuthenticated: true, isLoading: false });
      },
      setLoading: (loading) => {
        set({ isLoading: loading });
      },
      logout: () => {
        set({ user: null, token: null, isAuthenticated: false });
      },
    }),
    {
      name: 'reviewmesh-auth',
      partialize: (state) => ({ user: state.user, token: state.token }),
    },
  ),
);
