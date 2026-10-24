import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { PdfTemplate } from '@/lib/pdfForms';
interface Context { catalog: { name: string; revision: string; verified_on: string; withdrawn: boolean; superseded: boolean; recheck_due: boolean }[]; copies: { id: string; created_at: string }[]; nextCursor: string | null }
interface Comparison { createdAt: string; fields: { name: string; label: string; answerKind: string; prior: string }[] }
export function FormRenewalComparison({ patientId, template, answers, onUse }: { patientId: string; template: PdfTemplate; answers: Record<string, string>; onUse: (name: string, value: string) => void }) {
  const ui = useUiTranslation(), client = useWorkflowClient(`form-comparison:${patientId}:${template.id}`);
  const [context, setContext] = useState<Context | null>(null), [comparison, setComparison] = useState<Comparison | null>(null), [request, setRequest] = useState('');
  async function load(cursor?: string) { const result = await client.run<Context>('care-catalog/form-context', { patientId, templateId: template.id, ...(cursor ? { cursor } : {}) }); if (result) setContext(result); }
  return <details className="rounded border p-3 space-y-3"><summary>{ui('Form revision and previous completion')}</summary>
    <Button disabled={client.busy} variant="outline" onClick={() => void load()}>{ui('Check catalog and previous copies')}</Button>
    {context?.catalog.map((entry, i) => <p key={i} role={entry.withdrawn || entry.superseded || entry.recheck_due ? 'alert' : undefined}><span translate="no">{entry.name} · {entry.revision} · {entry.verified_on}</span> · {ui(entry.withdrawn ? 'Withdrawn template — obtain a current blank' : entry.superseded ? 'Newer catalog version available — review before use' : entry.recheck_due ? 'Source verification needs renewal' : 'Recorded catalog verification')}</p>)}
    {context?.copies.map(copy => <Button key={copy.id} variant="outline" disabled={client.busy} onClick={async () => { const value = await client.run<Comparison>('care-catalog/compare-form', { patientId, templateId: template.id, copyId: copy.id }); if (value) setComparison(value); }}>{ui('Compare completed copy')} · {copy.created_at}</Button>)}
    {context?.nextCursor && <Button variant="outline" onClick={() => void load(context.nextCursor!)}>{ui('Next page')}</Button>}
    {comparison && <div><p>{ui('Prior answers are historical, not current facts. Only factual fields can be explicitly copied; every copied answer requires review again.')}</p>
      {comparison.fields.map(field => <div key={field.name} className="grid gap-2 rounded border p-2 md:grid-cols-3"><strong translate="no">{field.label}</strong><p className="whitespace-pre-wrap" translate="no">{field.prior}</p><div><p className="whitespace-pre-wrap" translate="no">{answers[field.name] ?? ''}</p>
        {field.answerKind === 'factual' && <Button variant="outline" disabled={!field.prior || client.busy} onClick={() => onUse(field.name, field.prior)}>{ui('Copy historical fact for review')}</Button>}</div></div>)}
    </div>}
    <Button variant="outline" onClick={() => setRequest(template.fields.filter(field => field.required && !(answers[field.name] ?? '').trim()).map(field => `• ${field.label}`).join('\n'))}>{ui('Prepare missing-information list')}</Button>
    {request && <div><p>{ui('Unsent missing-information list. Decide who can answer each item; judgment fields still require a clinician. Nothing has been requested from a patient.')}</p><pre className="whitespace-pre-wrap" translate="no">{request}</pre></div>}
    {client.error && <p role="alert" lang="en">{client.error}</p>}
  </details>;
}
