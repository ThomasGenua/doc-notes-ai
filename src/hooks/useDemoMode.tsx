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
    // App now requires Lovable Cloud auth at root. Demo mode is opt-in only.
    // Honor an existing explicit demo session, but never auto-enable it.
    try {
      return localStorage.getItem('demo_mode') === 'true';
    } catch {
      return false;
    }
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

// Demo user object for unauthenticated exploration.
// Uses the nil UUID so Supabase queries with `.eq('physician_id', user.id)`
// are valid and simply return zero rows (clean empty state) instead of throwing.
export const DEMO_USER_ID = '00000000-0000-0000-0000-000000000000';
export const DEMO_USER = {
  id: DEMO_USER_ID,
  email: 'demo@docnotes.ai',
  user_metadata: {
    full_name: 'Demo Physician',
  },
};
