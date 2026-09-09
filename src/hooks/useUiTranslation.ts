import { useContext } from 'react';
import { LanguageContext } from '@/lib/uiLanguageContext';
import { uiMessage, type UiParams } from '@/lib/uiMessages';

// Shared presentation components also render in standalone tests/previews.
// Production roots always install the provider; absent one, render source English.
export const useUiTranslation = () => {
  const context = useContext(LanguageContext);
  return context?.ui ?? ((source: string, params?: UiParams) => uiMessage('en', source, params));
};
