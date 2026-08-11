import { useState, useEffect, createContext, useContext, ReactNode } from 'react';
// The user and session shapes now come from the API adapter itself rather than
// from supabase-js, which is being removed. They are deliberately smaller than
// GoTrue's User/Session — see SessionUser in src/lib/api/client.ts for what the
// server actually returns — so anything reading a field GoTrue used to promise
// will now fail to compile here instead of reading undefined at runtime.
import type { Session, SessionUser } from '@/lib/api/client';
import { supabase } from '@/integrations/supabase/client';
import { DEMO_USER } from '@/hooks/useDemoMode';
import { clearLocalPhiCaches } from '@/lib/localPhi';

const isDemoModeActive = () => {
  if (typeof window === 'undefined') return false;
  try { return localStorage.getItem('demo_mode') === 'true'; } catch { return false; }
};

export type Country = 'US' | 'CA';

interface AuthContextType {
  user: SessionUser | null;
  session: Session | null;
  loading: boolean;
  signUp: (email: string, password: string, fullName: string, country: Country) => Promise<{ error: Error | null }>;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Get initial session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    });

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    });

    // Braces matter: unsubscribe() returns the Set.delete() boolean, and an
    // effect cleanup must return void. Returning the call's value directly
    // hands React a non-void destructor.
    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const signUp = async (email: string, password: string, fullName: string, country: Country) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/`,
        data: {
          full_name: fullName,
          country: country,
        },
      },
    });

    // Update the profiles table with country preference
    if (!error && data.user) {
      setTimeout(async () => {
        await supabase.from('profiles').upsert({
          user_id: data.user!.id,
          full_name: fullName,
          country: country,
        }, { onConflict: 'user_id' });
      }, 0);
    }

    return { error: error as Error | null };
  };

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    return { error: error as Error | null };
  };

  const signOut = async () => {
    // Demo mode injects a synthetic user, so it must be cleared too or the
    // app keeps treating the visitor as signed in after logout.
    try { localStorage.removeItem('demo_mode'); } catch { /* ignore */ }
    // Signing out on a shared clinic workstation previously left the departing
    // physician's search history — which is patient names — for whoever signed
    // in next. None of these keys are user-scoped, so the next account simply
    // read the previous one's.
    clearLocalPhiCaches();
    try {
      await supabase.auth.signOut();
    } catch {
      // Already-invalid session: fall through and clear local state anyway.
    }
    setSession(null);
    setUser(null);
    // Hard navigation guarantees every cached view/provider resets.
    window.location.href = '/auth';
  };


  return (
    <AuthContext.Provider value={{ user, session, loading, signUp, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  // In demo mode, surface a synthetic user so views that gate fetches on
  // `if (user)` proceed and render empty states instead of looping skeletons.
  // Real Supabase queries return zero rows for the nil UUID, which is harmless.
  if (!context.user && isDemoModeActive()) {
    return { ...context, user: DEMO_USER as unknown as SessionUser };
  }
  return context;
}
