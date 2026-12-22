import { useState, useEffect, useRef, createContext, useContext, ReactNode } from 'react';
// The user and session shapes now come from the API adapter itself rather than
// from supabase-js, which is being removed. They are deliberately smaller than
// GoTrue's User/Session — see SessionUser in src/lib/api/client.ts for what the
// server actually returns — so anything reading a field GoTrue used to promise
// will now fail to compile here instead of reading undefined at runtime.
import type { Session, SessionUser } from '@/lib/api/client';
import { supabase } from '@/integrations/supabase/client';
import { clearPhiBrowserStorage } from '@/lib/phiStorage';
import { clearServiceWorkerCaches } from '@/lib/serviceWorker';
import { clearEmrHelper } from '@/lib/emrHelper';
import { unsavedWork } from '@/lib/unsavedWork';
import { DEMO_USER } from '@/hooks/useDemoMode';
import { signInPageAfterSignOut } from '@/lib/signOutDestination';

const isDemoModeActive = () => {
  if (typeof window === 'undefined') return false;
  try { return localStorage.getItem('demo_mode') === 'true'; } catch { return false; }
};

export type { JurisdictionCode as Country } from '@/lib/jurisdiction';
import type { JurisdictionCode as Country } from '@/lib/jurisdiction';

/** An auth failure, with the server's code when it sent one (e.g. 'email_unconfirmed'). */
export type AuthFailure = Error & { code?: string };

interface AuthContextType {
  user: SessionUser | null;
  session: Session | null;
  loading: boolean;
  signUp: (email: string, password: string, fullName: string, country: Country, province?: string, partner?: string) => Promise<{ error: Error | null }>;
  signIn: (
    email: string,
    password: string,
  ) => Promise<{ error: AuthFailure | null; requiresTwoFactor?: boolean; pendingToken?: string }>;
  verifyTwoFactor: (pendingToken: string | null, code: string) => Promise<{ error: Error | null }>;
  /** `idle` when the timeout did it rather than the person, so the sign-in page can say so. */
  signOut: (reason?: 'idle') => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const signedInRef = useRef(false);

  useEffect(() => {
    let active = true, restored = false, observed = false;
    // Get initial session
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!active) return;
      restored = true;
      // A newer auth event (including security sign-out) wins over the initial read.
      if (observed) return;
      signedInRef.current = Boolean(session);
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    });

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      // The adapter emits an initial null snapshot while cookie restoration is
      // still pending. It is not a completed sign-out and must not redirect a
      // deep link through /auth, dropping its invitation locator.
      if (!restored && !session && !signedInRef.current) return;
      observed = true;
      // Signed out from somewhere other than signOut() below — another tab,
      // or a revoked session found at refresh. localStorage is shared and was
      // cleared by whichever tab signed out, but this tab's sessionStorage is
      // its own, and holds clinical text that must not outlive the session.
      if (event === 'SIGNED_OUT' && signedInRef.current) {
        unsavedWork.abandon();
        clearPhiBrowserStorage();
        // The EMR helper extension is one per browser, not per tab, and nothing
        // has told it yet when the session was revoked from elsewhere.
        clearEmrHelper();
      }
      signedInRef.current = Boolean(session);
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    });

    // Braces matter: unsubscribe() returns the Set.delete() boolean, and an
    // effect cleanup must return void. Returning the call's value directly
    // hands React a non-void destructor.
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const signUp = async (email: string, password: string, fullName: string, country: Country, province?: string, partner?: string) => {
    // The server stores the country on the new profile (register() in
    // server/src/auth/registration.ts). A profile upsert from here used to do
    // it, and always failed: there is no session until the address is
    // verified, so every account fell back to the column's default.
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/`,
        data: {
          full_name: fullName,
          country: country,
          ...(country === 'CA' && province ? { province } : {}),
          ...(partner ? { partner } : {}),
        },
      },
    });

    return { error: error as Error | null };
  };

  const signIn = async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (error) return { error: error as AuthFailure };
    if (data.requiresTwoFactor) {
      return { error: null, requiresTwoFactor: true as const, pendingToken: data.pendingToken };
    }
    return { error: null };
  };

  const verifyTwoFactor = async (pendingToken: string | null, code: string) => {
    const { error } = await supabase.auth.verifyTwoFactor({ pendingToken, code });
    return { error: error as Error | null };
  };

  const signOut = async (reason?: 'idle') => {
    const noteKept = unsavedWork.hasKept();
    unsavedWork.abandon();
    // Demo mode injects a synthetic user, so it must be cleared too or the
    // app keeps treating the visitor as signed in after logout.
    try { localStorage.removeItem('demo_mode'); } catch { /* ignore */ }

    // Several features keep clinical records in localStorage, and those
    // outlive the session unless something removes them. On a shared clinic
    // workstation that means the next person to sit down can read the previous
    // clinician's patients — search history is patient names — out of the
    // developer console. Cleared before the network call so a failing sign-out
    // cannot skip it.
    //
    // Deliberately partial: `clearPhiBrowserStorage` purges only the stores
    // that have a copy elsewhere. See src/lib/phiStorage.ts.
    clearPhiBrowserStorage();
    // CacheStorage too. The service worker only ever stores build assets and
    // the empty shell, so this should be a no-op — but a cache that survives
    // sign-out on a shared workstation is not something to leave resting on
    // "should".
    clearServiceWorkerCaches();
    // And the EMR helper extension, where one is installed: it holds the last
    // note it was sent for up to fifteen minutes, and the workstation can
    // change hands sooner than that.
    clearEmrHelper();

    try {
      await supabase.auth.signOut();
    } catch {
      // Already-invalid session: fall through and clear local state anyway.
    }
    setSession(null);
    setUser(null);
    // Hard navigation guarantees every cached view/provider resets. The front
    // desk and the console come back to their own sign-in.
    window.location.href = signInPageAfterSignOut(
      window.location.pathname,
      reason === 'idle' ? (noteKept ? 'idle-note' : 'idle') : undefined,
    );
  };


  return (
    <AuthContext.Provider value={{ user, session, loading, signUp, signIn, verifyTwoFactor, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

/**
 * The auth context, or undefined outside an AuthProvider.
 *
 * For the rare component that must tolerate rendering outside the provider
 * (CountryAuthSync during HMR or provider reordering). Calling useAuth() in a
 * try/catch instead violates the rules of hooks — the call becomes
 * conditional — which is exactly the bug this hook exists to avoid.
 */
export function useOptionalAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) return undefined;
  // In demo mode, surface a synthetic user so views that gate fetches on
  // `if (user)` proceed and render empty states instead of looping skeletons.
  // Real Supabase queries return zero rows for the nil UUID, which is harmless.
  if (!context.user && isDemoModeActive()) {
    return { ...context, user: DEMO_USER as unknown as SessionUser };
  }
  return context;
}

export function useAuth() {
  const context = useOptionalAuth();
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
