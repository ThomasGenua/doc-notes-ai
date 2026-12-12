import { useState } from 'react';

// Consent applies only to the current visit. Do not persist a browser identifier.
export function HomepageVisit({ french }: { french: boolean }) {
  const [state, setState] = useState<'idle' | 'pending' | 'sent' | 'failed'>('idle');
  const allowed = () => location.pathname === '/' && !location.search && !location.hash
    && navigator.doNotTrack !== '1' && !(navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl;
  if (typeof window === 'undefined' || !allowed()) return null;
  async function countVisit() {
    if (state !== 'idle' || !allowed()) return;
    setState('pending');
    try {
      const api = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
      const response = await fetch(`${api}/public/homepage-visit`, {
        method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ consent: true }),
        signal: AbortSignal.timeout(5000),
      });
      setState(response.ok ? 'sent' : 'failed');
    } catch { setState('failed'); }
  }
  if (state === 'sent') return <span role="status">{french ? 'Visite envoyée.' : 'Visit sent.'}</span>;
  if (state === 'failed') return <span role="status">{french ? 'Envoi non confirmé.' : 'Visit could not be confirmed.'}</span>;
  return <button type="button" className="text-left underline" disabled={state === 'pending'} onClick={countVisit}>
    {french ? 'Autoriser Google Analytics à compter cette visite de la page d’accueil uniquement'
      : 'Allow Google Analytics to count this homepage visit only'}
  </button>;
}
