import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type Language = 'en' | 'fr';
type LanguageContextValue = { language: Language; setLanguage: (language: Language) => void };
const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => {
    if (typeof window === 'undefined') return 'en';
    const stored = window.localStorage.getItem('gptdoc-lang');
    if (stored === 'en' || stored === 'fr') return stored;
    return window.navigator.language.toLowerCase().startsWith('fr') ? 'fr' : 'en';
  });
  useEffect(() => {
    window.localStorage.setItem('gptdoc-lang', language);
    document.documentElement.lang = language;
  }, [language]);
  return <LanguageContext.Provider value={{ language, setLanguage }}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error('useLanguage must be used within LanguageProvider');
  return context;
}
