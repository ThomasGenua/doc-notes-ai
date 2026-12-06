import { useState, useEffect, createContext, useContext, ReactNode } from 'react';
// The user and session shapes now come from the API adapter itself rather than
// from api-js, which is being removed. They are deliberately smaller than
// GoTrue's User/Session — see SessionUser in src/lib/api/client.ts for what the
// server actually returns — so anything reading a field GoTrue used to promise
// will now fail to compile here instead of reading undefined at runtime.
import type { Session, SessionUser } from '@/lib/api/client';
import { api } from '@/lib/api/client';
import { clearPhiBrowserStorage } from '@/lib/phiStorage';
import { clearServiceWorkerCaches } from '@/lib/serviceWorker';
export type CountryCode = 'CA' | 'GB' | 'US';

export interface DoctorRegistration {
  accountType?: 'doctor';
  fullName: string;
  country: CountryCode;
  region: string;
  licensingAuthority: string;
  licenseNumber: string;
  specialty: string;
  practiceSetting: 'independent_custodian' | 'institution_agent';
  privacyOfficerApproval: boolean;
}

type Registration = DoctorRegistration | {
  accountType: 'admin_staff';
  fullName: string;
  country: CountryCode;
  jobTitle?: string;
  organizationName?: string;
};

interface AuthContextType {
  user: SessionUser | null;
  session: Session | null;
  loading: boolean;
  signUp: (email: string, password: string, registration: Registration) => Promise<{ error: Error | null }>;
  /**
   * When the account has two-factor on, a correct password returns
   * `requiresTwoFactor` and a `pendingToken` instead of a session; pass it
   * to verifyTwoFactor with the code.
   */
  signIn: (
    email: string,
    password: string,
    remember?: boolean,
  ) => Promise<{ error: Error | null; requiresTwoFactor?: boolean; pendingToken?: string }>;
  verifyTwoFactor: (pendingToken: string, code: string, remember?: boolean) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let restoring = true;

    // Listen for auth changes
    const { data: { subscription } } = api.auth.onAuthStateChange((event, session) => {
      if (!active) return;

      // The adapter announces its current in-memory state immediately. On a
      // hard refresh that state is empty until getSession() exchanges the
      // secure refresh cookie for a new access token. Treating this initial
      // notification as a real sign-out sent protected routes to /auth for a
      // moment (and cleared recoverable clinical data) before sending the
      // clinician back to the page they were already using.
      if (restoring && event === 'SIGNED_OUT' && !session) return;

      if (event === 'SIGNED_OUT') {
        // Server-enforced suspension or professional-verification expiry can
        // end the session without the user pressing the Sign out button. The
        // same PHI cleanup must run on that path as on a manual sign-out.
        clearPhiBrowserStorage();
        clearServiceWorkerCaches();
      }
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    });

    // Restore after the listener is installed so a concurrent refresh/sign-in
    // cannot be missed. Protected routes remain in their loading state until
    // this request has reached a definitive authenticated/anonymous result.
    void api.auth.getSession()
      .then(({ data: { session } }) => {
        if (!active) return;
        if (!session) {
          // This is the definitive result, unlike the adapter's synthetic
          // initial notification above. An expired/revoked refresh cookie must
          // still receive the same local clinical-data cleanup as sign-out.
          clearPhiBrowserStorage();
          clearServiceWorkerCaches();
        }
        setSession(session);
        setUser(session?.user ?? null);
      })
      .finally(() => {
        restoring = false;
        if (active) setLoading(false);
      });

    // Braces matter: unsubscribe() returns the Set.delete() boolean, and an
    // effect cleanup must return void. Returning the call's value directly
    // hands React a non-void destructor.
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);


  const asAuthError = (error: { message: string; code?: string; status?: number } | null): Error | null => {
    if (!error) return null;
    // API client returns a plain `{ message, code }` object. Callers (Auth toast,
    // PatientPortal) check `instanceof Error` or read `.message`; without this
    // wrap, invalid credentials became a generic "Sign in failed" toast.
    const err = new Error(error.message);
    if (error.code) (err as Error & { code?: string }).code = error.code;
    if (error.status != null) (err as Error & { status?: number }).status = error.status;
    return err;
  };
  const signUp = async (email: string, password: string, registration: Registration) => {
    const data = registration.accountType === 'admin_staff'
      ? { job_title: registration.jobTitle, organization_name: registration.organizationName }
      : {
          province: registration.region,
          licensing_college: registration.licensingAuthority,
          license_number: registration.licenseNumber,
          specialty: registration.specialty,
          practice_setting: registration.practiceSetting,
          privacy_officer_approval: registration.privacyOfficerApproval,
        };
    const { error } = await api.auth.signUp({
      accountType: registration.accountType ?? 'doctor',
      email,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/`,
        data: {
          full_name: registration.fullName,
          country: registration.country,
          ...data,
        },
      },
    });

    return { error: asAuthError(error) };
  };

  const signIn = async (email: string, password: string, remember = false) => {
    const { data, error } = await api.auth.signInWithPassword({
      email,
      password,
      remember,
    });
    if (error) return { error: asAuthError(error) };
    if (data.requiresTwoFactor && data.pendingToken) {
      return { error: null, requiresTwoFactor: true, pendingToken: data.pendingToken };
    }
    return { error: null };
  };

  const verifyTwoFactor = async (pendingToken: string, code: string, remember = false) => {
    const { error } = await api.auth.verifyTwoFactor({ pendingToken, code, remember });
    return { error: asAuthError(error) };
  };

  const signOut = async () => {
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

    try {
      await api.auth.signOut();
    } catch {
      // Already-invalid session: fall through and clear local state anyway.
    }
    setSession(null);
    setUser(null);
    // Hard navigation guarantees every cached view/provider resets.
    window.location.href = '/auth';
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
  return context;
}

export function useAuth() {
  const context = useOptionalAuth();
  if (context === undefined) {
    throw new Error('Application is temporarily unavailable');
  }
  return context;
}
