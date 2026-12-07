import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react';
import { apiFetch, clearAuthSession, getAccessToken, setAuthSession } from '@/services/api';
import { apiV1Fetch, isBackendApiMode, type SessionContext } from '@/services/backendApi';
import { readEmbedFromSearch } from '@/lib/embedMode';

interface AuthUser {
  id?: number | string;
  name: string;
  email: string;
  role: string;
}

interface AuthContextType {
  user: AuthUser | null;
  isAuthenticated: boolean;
  authMode: 'legacy' | 'backend';
  sessionLoading: boolean;
  isAdmin: boolean;
  isAnalytics: boolean;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  loginWithToken: (accessToken: string) => Promise<{ success: boolean; error?: string }>;
  loginWithSession: () => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

function getStoredUser(): AuthUser | null {
  try {
    const stored = localStorage.getItem('ne_auth_user');
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

function applySessionUser(session: SessionContext): AuthUser {
  return {
    id: session.admin_user_id,
    name: session.display_name,
    email: session.email,
    role: session.role,
  };
}

function isAdminUiSession(session: SessionContext): boolean {
  return session.source === 'platform' || session.source === 'iap';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const authMode = isBackendApiMode() ? 'backend' : 'legacy';

  const loginWithSession = useCallback(async () => {
    const token = getAccessToken();
    if (!token || token === 'backend-session') {
      return { success: false, error: 'Sign in required' };
    }
    const res = await apiV1Fetch<SessionContext>('/auth/session');
    if (!res.ok || !res.data) {
      return { success: false, error: res.error || 'Session unavailable' };
    }
    if (isBackendApiMode() && !isAdminUiSession(res.data)) {
      return { success: false, error: 'Sign in required' };
    }
    const authUser = applySessionUser(res.data);
    setAuthSession({
      accessToken: token,
      user: authUser,
    });
    setUser(authUser);
    return { success: true };
  }, []);

  useEffect(() => {
    if (readEmbedFromSearch(window.location.search)) {
      setSessionLoading(false);
      return;
    }
    if (!isBackendApiMode()) {
      setUser(getStoredUser());
      setSessionLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      const token = getAccessToken();
      if (!token || token === 'backend-session') {
        clearAuthSession();
        if (!cancelled) {
          setUser(null);
          setSessionLoading(false);
        }
        return;
      }
      const result = await loginWithSession();
      if (!cancelled && !result.success) {
        clearAuthSession();
        setUser(null);
      }
      if (!cancelled) setSessionLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [loginWithSession]);

  const login = useCallback(
    async (email: string, password: string) => {
      if (isBackendApiMode()) {
        const res = await apiV1Fetch<{
          access_token: string;
          user: { id: string; email: string; display_name: string; role: string };
        }>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        if (!res.ok || !res.data?.access_token || !res.data.user) {
          return { success: false, error: res.error || 'Invalid username or password' };
        }
        const authUser: AuthUser = {
          id: res.data.user.id,
          name: res.data.user.display_name,
          email: res.data.user.email,
          role: res.data.user.role,
        };
        setAuthSession({
          accessToken: res.data.access_token,
          user: authUser,
        });
        setUser(authUser);
        return { success: true };
      }

      const res = await apiFetch<{
        accessToken: string;
        refreshToken: string;
        user: { id: number; name: string; email: string; role: string };
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });

      if (!res.ok || !res.data?.accessToken) {
        return {
          success: false,
          error: res.error || 'Invalid email or password. Please try again.',
        };
      }

      const authUser: AuthUser = {
        id: res.data.user.id,
        name: res.data.user.name,
        email: res.data.user.email,
        role: res.data.user.role,
      };
      setAuthSession({
        accessToken: res.data.accessToken,
        refreshToken: res.data.refreshToken,
        user: authUser,
      });
      setUser(authUser);
      return { success: true };
    },
    [],
  );

  const loginWithToken = useCallback(async (accessToken: string) => {
    if (!accessToken || accessToken === 'backend-session') {
      return { success: false, error: 'Sign in required' };
    }
    setAuthSession({
      accessToken,
      user: { name: '', email: '', role: '' },
    });
    return loginWithSession();
  }, [loginWithSession]);

  const logout = useCallback(async () => {
    if (isBackendApiMode()) {
      try {
        await apiV1Fetch('/auth/logout', { method: 'POST' });
      } catch {
        /* ignore */
      }
    }
    setUser(null);
    clearAuthSession();
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        authMode,
        sessionLoading,
        isAdmin: String(user?.role || '').toUpperCase() === 'ADMIN',
        isAnalytics: String(user?.role || '').toUpperCase() === 'ANALYTICS',
        login,
        loginWithToken,
        loginWithSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
