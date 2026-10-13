import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ConnectedSourcePicker } from './ConnectedSourcePicker';
import { useWorkflowClient, type ClinicalSource } from '@/lib/connectedWorkflows';
interface Answer { excerpts: Array<{ sourceId: string; kind: 'note'|'document'|'chart'; quote: string; label: string; date: string; page: string | null }>; conflicting: boolean; scope: string }
export function ChartQuestionPanel({ patientId }: { patientId: string }) {
  const ui=useUiTranslation();
  const client = useWorkflowClient(patientId), [sources, setSources] = useState<ClinicalSource[]>([]), [question, setQuestion] = useState(''), [answer, setAnswer] = useState<Answer | null>(null), [open, setOpen] = useState<string | null>(null);
  const [sourceText, setSourceText] = useState('');
  return <section className="space-y-4" aria-label={ui("Ask this chart")}>
    <p>{ui("Ask a question about selected records held in this app. Answers are exact source excerpts, not medical advice or a complete external EMR search.")}</p>
    <ConnectedSourcePicker patientId={patientId} selected={sources} onChange={v => { setSources(v); setAnswer(null); setOpen(null); setSourceText(''); }} disabled={client.busy} />
    <label className="block">{ui("Chart question")}<textarea className="block w-full rounded border bg-background p-2" maxLength={800} value={question} disabled={client.busy} onChange={e => { setQuestion(e.target.value); setAnswer(null); setOpen(null); setSourceText(''); }} placeholder={ui("When was the medication last changed?")} /></label>
    <Button disabled={client.busy || !sources.length || question.trim().length < 5} onClick={async () => { setAnswer(null); setOpen(null); setSourceText(''); const value = await client.run<Answer>('chart/ask', { patientId, question, sources: sources.map(({ id, kind }) => ({ id, kind })) }); if (value) setAnswer(value); }}>{ui(client.busy ? 'Checking selected records…' : 'Find source-backed answer')}</Button>
    {client.error && <p role="alert">{ui(client.error)}</p>}
    {answer && <div className="space-y-3" aria-live="polite">
      {!answer.excerpts.length && <p>{ui("No verified answer was found in the selected records.")}</p>}
      {answer.conflicting && <p role="alert">{ui("The selected records may disagree. Review both sources; no conflict was resolved automatically.")}</p>}
      {answer.excerpts.map((ref, index) => <article key={`${ref.sourceId}:${index}`} className="rounded border p-3">
        <blockquote className="whitespace-pre-wrap">{ref.quote}</blockquote>
        <Button variant="link" disabled={client.busy} onClick={async () => { if (open === `${index}`) { setOpen(null); return; } setSourceText(''); const data = await client.run<{ source: { content: string } }>('chart/source', { patientId, source: [{ id: ref.sourceId, kind: ref.kind }] }); if (data) { setOpen(`${index}`); setSourceText(data.source.content); } }} aria-expanded={open === `${index}`}>{ui("Source:")} {ref.label}{ref.page && `, page ${ref.page}`} · {new Date(ref.date).toLocaleDateString()}</Button>
        {open === `${index}` && <div className="space-y-2"><p className="text-sm">{ui("Current reviewed source text. If the quoted passage has changed, ask again. Document originals remain available on the chart Timeline.")}</p><pre className="max-h-80 overflow-auto whitespace-pre-wrap text-sm">{sourceText.includes(ref.quote) ? <>{sourceText.slice(0, sourceText.indexOf(ref.quote))}<mark>{ref.quote}</mark>{sourceText.slice(sourceText.indexOf(ref.quote) + ref.quote.length)}</> : sourceText}</pre></div>}
      </article>)}<p className="text-sm text-muted-foreground">{ui(answer.scope)}</p>
    </div>}
  </section>;
}
