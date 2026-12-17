import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/AuthContext';
import { readEmbedFromSearch } from '@/lib/embedMode';
import { isPublicPath } from '@/lib/publicPaths';

/** Admin UI pages require a real sign-in. Embed dashboards stay open for Refex One / CEO URLs. */
export default function RequireAuth({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, sessionLoading } = useAuth();
  const location = useLocation();
  const embed = readEmbedFromSearch(location.search);

  if (isPublicPath(location.pathname) || embed) {
    return <>{children}</>;
  }

  if (sessionLoading) {
    return (
      <div className="min-h-screen app-canvas flex items-center justify-center">
        <p className="text-sm text-foreground-500">Checking sign-in…</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  return <>{children}</>;
}
