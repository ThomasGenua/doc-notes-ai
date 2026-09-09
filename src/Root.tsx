import { lazy } from 'react';

// Keep the clinical application out of the rehearsal's module graph entirely.
const Root = lazy(() => window.location.pathname.replace(/\/+$/, '') === '/practice'
  ? import('./pages/PracticeEncounter') : import('./App'));
export default Root;
