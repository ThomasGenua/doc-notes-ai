import { useState } from 'react';
import { useWorkspaceRegion } from '@/hooks/useWorkspaceRegion';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { REGION_LABELS, REGION_SOURCE_LABELS, type RegionPreference } from '@/lib/workspaceRegion';
import { Button } from '@/components/ui/button';

import { RegionalReferences } from './RegionalReferences';

export function WorkspaceResources({ openResearch, openSettings }: { openResearch: () => void; openSettings: () => void }) {
  const { region, ready, failed } = useWorkspaceRegion();
  const ui = useUiTranslation();
  if (!ready && !failed) return null;
  return <section className="space-y-3 rounded-lg border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">{ui('Featured resources')} · {ui(REGION_LABELS[region])}</h2>
      <button type="button" className="text-sm underline" onClick={openSettings}>{ui('Change featured region')}</button>
    </div>
    <RegionalReferences region={region}/>
    <Button size="sm" variant="outline" onClick={openResearch}>{ui('Open research workspace')}</Button>
  </section>;
}

export function WorkspaceRegionSetting() {
  const ui = useUiTranslation();
  const state = useWorkspaceRegion();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function choose(next: RegionPreference) {
    setBusy(true); setMessage('');
    try { await state.save(next); setMessage(ui('Featured region saved.')); }
    catch (e) { setMessage(e instanceof Error ? e.message : ui('Could not save the region.')); }
    finally { setBusy(false); }
  }
  return <section className="space-y-2 rounded-lg border bg-card p-4">
    <label className="block font-medium" htmlFor="featured-region">{ui('Featured resources')}</label>
    <select className="w-full rounded border bg-background p-2" id="featured-region" value={state.preference} disabled={busy || !state.ready}
      onChange={e => void choose(e.target.value as RegionPreference)}>
      <option value="auto">{ui('Automatic (sign-in location)')}</option>
      <option value="practice">{ui('Follow my practice location')}</option>
      {(['CA','US','GB','international'] as const).map(code => <option key={code} value={code}>{ui(REGION_LABELS[code])}</option>)}
    </select>
    {state.ready && <p className="text-sm">{ui(REGION_LABELS[state.region])} · {ui(REGION_SOURCE_LABELS[state.source])}</p>}
    <p className="text-sm text-muted-foreground">{ui('This setting personalizes research links and learning tools. Billing and chart filing follow your practice.')}</p>
    {state.failed && <Button size="sm" variant="outline" onClick={state.reload}>{ui('Retry region lookup')}</Button>}
    {message && <p role="status">{message}</p>}
  </section>;
}
