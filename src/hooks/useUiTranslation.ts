import { useContext } from 'react';
import { LanguageContext } from '@/lib/uiLanguageContext';
import { inEnglish } from '@/lib/uiMessageFormat';

// Shared presentation components also render in standalone tests/previews.
// Production roots always install the provider; absent one, render source English.
export const useUiLanguage = () => useContext(LanguageContext)?.language ?? 'en';
export const useUiTranslation = () => {
  const context = useContext(LanguageContext);
  return context?.ui ?? inEnglish;
};
