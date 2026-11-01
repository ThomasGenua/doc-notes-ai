import { lazy } from 'react';
import { LanguageProvider } from './hooks/useLanguage';

// Keep the clinical application out of the rehearsal's module graph entirely.
const Entry = lazy(() => window.location.pathname.replace(/\/+$/, '') === '/practice'
  ? import('./pages/PracticeEncounter')
  : /^\/(app|setup|auth|portal|find-care|admin|oscar)(\/|$)/.test(window.location.pathname)
    ? import('./App') : import('./PublicApp'));
const Root = () => <LanguageProvider><Entry /></LanguageProvider>;
export default Root;
