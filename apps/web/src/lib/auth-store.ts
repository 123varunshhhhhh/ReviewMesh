import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface GitHubUser {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
}

interface AuthState {
  user: GitHubUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  setUser: (user: GitHubUser | null) => void;
  setLoading: (loading: boolean) => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      isAuthenticated: false,
      isLoading: true,
      setUser: (user) => set({ user, isAuthenticated: !!user, isLoading: false }),
      setLoading: (loading) => set({ isLoading: loading }),
      logout: () => set({ user: null, isAuthenticated: false }),
    }),
    {
      name: 'reviewmesh-auth',
      partialize: (state) => ({ user: state.user }),
    },
  ),
);
