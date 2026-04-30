import { createContext, useContext, useState, ReactNode } from 'react';

interface DemoModeContextType {
  isDemoMode: boolean;
  enterDemoMode: () => void;
  exitDemoMode: () => void;
}

const DemoModeContext = createContext<DemoModeContextType | undefined>(undefined);

export function DemoModeProvider({ children }: { children: ReactNode }) {
  const [isDemoMode, setIsDemoMode] = useState(() => {
    if (typeof window === 'undefined') return false;
    if (localStorage.getItem('demo_mode') === 'true') return true;
    // If there's no persisted Supabase session, opt the visitor into demo
    // mode immediately so previews never flash a redirect to /auth.
    try {
      const hasSupabaseSession = Object.keys(localStorage).some(
        (k) => k.startsWith('sb-') && k.endsWith('-auth-token')
      );
      if (!hasSupabaseSession) {
        localStorage.setItem('demo_mode', 'true');
        return true;
      }
    } catch {
      // ignore storage access errors (private mode, etc.)
    }
    return false;
  });

  const enterDemoMode = () => {
    localStorage.setItem('demo_mode', 'true');
    setIsDemoMode(true);
  };

  const exitDemoMode = () => {
    localStorage.removeItem('demo_mode');
    setIsDemoMode(false);
  };

  return (
    <DemoModeContext.Provider value={{ isDemoMode, enterDemoMode, exitDemoMode }}>
      {children}
    </DemoModeContext.Provider>
  );
}

export function useDemoMode() {
  const context = useContext(DemoModeContext);
  if (context === undefined) {
    throw new Error('useDemoMode must be used within a DemoModeProvider');
  }
  return context;
}

// Demo user object for unauthenticated exploration
export const DEMO_USER = {
  id: 'demo-user-id',
  email: 'demo@medflow.com',
  user_metadata: {
    full_name: 'Demo Physician',
  },
};
