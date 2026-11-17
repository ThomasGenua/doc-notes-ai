import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { rememberInvitationLink } from '@/lib/pendingInvitation';

/**
 * Authentication boundary for every clinician-only route.
 *
 * This prevents protected page trees from mounting while the refresh-cookie
 * session is still being resolved. The API remains the authorization boundary;
 * this component controls navigation and avoids unauthenticated data loading.
 */
export function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) {
    // A clinic invitation link must outlast sign-up, verification and setup.
    rememberInvitationLink(location.hash);
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/auth" replace state={{ returnTo }} />;
  }

  return <Outlet />;
}
