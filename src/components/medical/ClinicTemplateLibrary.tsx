import { useState } from 'react';
import { REGION_LABELS, type ResourceRegion } from '@/lib/workspaceRegion';
import { CommunityTemplates } from './CommunityTemplates';
import { TemplateTimingTrial } from './TemplateTimingTrial';
import type { EditableTemplate } from './ScribeTemplateEditor';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface Pack {
  id: string;
  name: string;
  version: number;
  source?: 'playbook';
  author?: string;
  clinic?: string;
  country?: ResourceRegion;
  content: { noteSections?: string[]; clinicApprovalReference: string; reviewBy: string };
}

const exampleVisit = new Map([
  ['symptoms', 'Cough since Monday.'],
  ['subjective', 'The patient reports a cough since Monday.'],
  ['history', 'The patient reports a cough since Monday.'],
  ['plan', 'Follow-up phone call planned.'],
]);

export function ClinicTemplateLibrary({ physicianId, onAdopted, usualTemplates = [], region }: { region?: ResourceRegion; usualTemplates?: EditableTemplate[]; physicianId: string; onAdopted: () => void }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient(physicianId);
  const [packs, setPacks] = useState<Pack[] | null>(null);
  const [notice, setNotice] = useState('');
  async function load() {
    setNotice('');
    const result = await client.run<{ items: Pack[] }>('practice-config/encounter-packs', {});
    if (!result) { setPacks(null); return; }
    const shared = await client.run<{ items: Pack[] }>('practice-config/shared-note-templates', {});
    setPacks(shared ? [...result.items.filter(p => p.content.noteSections?.length), ...shared.items] : null);
  }
  async function adopt(pack: Pack) {
    setNotice('');
    if (await client.run('practice-config/adopt-note-template', { id: pack.id, version: pack.version, source: pack.source })) {
      setNotice(ui('Template available in your note templates.'));
      onAdopted();
    }
  }
  return <section className="space-y-2 rounded-md border p-3">
    <CommunityTemplates physicianId={physicianId} templates={usualTemplates} region={region} onAdopted={onAdopted} />
    <Button type="button" variant="outline" disabled={client.busy} onClick={() => void load()}>{ui('Browse clinic-approved note templates')}</Button>
    {packs?.length === 0 && <p>{ui('No current clinic-approved note templates.')}</p>}
    {packs?.slice().sort((a,b) => Number(b.country === region && !!region) - Number(a.country === region && !!region)).map(pack => <details key={pack.id}>
      <summary>{pack.name} · v{pack.version}</summary>
      {pack.clinic && <p>{pack.clinic}{pack.country && <> · {ui(REGION_LABELS[pack.country])}</>}</p>}
      <p>{ui('Author')}: {pack.author ?? ui('You')} · {ui('Approval reference')}: {pack.content.clinicApprovalReference} · {ui('Review by')}: {pack.content.reviewBy}</p>
      <p>{ui('Synthetic visit preview')}</p>
      <p className="text-sm">{ui('Example visit: The patient reports a cough since Monday. A follow-up call is planned.')}</p>
      <pre className="whitespace-pre-wrap">{pack.content.noteSections?.map(heading => heading + ': ' + (exampleVisit.get(heading.trim().toLowerCase()) ?? '***')).join('\n')}</pre>
      <TemplateTimingTrial pack={pack} usualTemplates={usualTemplates}/>
      <Button type="button" disabled={client.busy} onClick={() => void adopt(pack)}>{ui('Add to my templates')}</Button>
    </details>)}
    {client.error && <p role="alert">{client.error}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
