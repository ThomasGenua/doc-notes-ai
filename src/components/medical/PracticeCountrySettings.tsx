import { useUiTranslation } from '@/hooks/useUiTranslation';
import { PracticeIdentifiers } from './PracticeIdentifiers';
import { useState } from 'react';
import { usePracticeJurisdiction } from '@/hooks/usePracticeJurisdiction';
import { api } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { jurisdictionOf } from '@/lib/jurisdiction';

export function PracticeCountrySettings() {
  const ui = useUiTranslation();
  const { practice, refresh, failed } = usePracticeJurisdiction();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (failed) return <p role="alert">{ui('Practice settings could not be loaded.')}</p>;
  if (!practice || !['owner', 'admin'].includes(practice.role ?? '') || practice.country === 'GB') return null;
  const next = practice.country === 'US' ? 'CA' : 'US';
  const target = jurisdictionOf(next);
  const targetName = next === 'US' ? ui('United States') : ui('Canada');
  async function changeCountry() {
    if (!practice || busy || !window.confirm(ui('Change {practice} to {country} for all members? Coding and billing options will use {system} and {currency}.', { practice: practice.name, country: targetName, system: target.diagnosisSystem, currency: target.currency }))) return;
    setBusy(true);
    try {
      const { data, error } = await api.from('practices').update({ country: next }).eq('id', practice.id).eq('country', practice.country).select('id').single();
      await refresh();
      window.dispatchEvent(new Event('workspace-region-changed'));
      setMessage(data && !error ? ui('Practice country saved.') : ui('Change could not be confirmed. Check the current country.'));
    } finally { setBusy(false); }
  }
  return <Card><CardHeader><CardTitle>{ui('Practice country')}</CardTitle></CardHeader><CardContent className="space-y-3">
    <p>{practice.name} · {practice.country === 'US' ? ui('United States') : ui('Canada')}</p>
    <Button variant="outline" disabled={busy} onClick={changeCountry}>{ui('Change to {country}', { country: targetName })}</Button>
    {practice.country === 'US' && <PracticeIdentifiers key={practice.id} practiceId={practice.id} />}
    <p role="status">{message}</p>
  </CardContent></Card>;
}
