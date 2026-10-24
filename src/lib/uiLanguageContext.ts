import { createContext } from 'react';
import type { Language } from './uiLanguage';
import type { UiParams } from './uiMessages';

export interface LanguageContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: string) => string;
  ui: (source: string, params?: UiParams) => string;
}
export const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);
