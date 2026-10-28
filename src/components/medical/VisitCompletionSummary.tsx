import type {EncounterBoard} from '@/lib/encounterWork';
import {visitCompletion} from '@/lib/visitCompletion';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {Button} from '@/components/ui/button';

export function VisitCompletionSummary({board,onStep,disabled}:{board:EncounterBoard;onStep:(step:number)=>void;disabled:boolean}) {
  const ui=useUiTranslation(),s=visitCompletion(board);
  const filingLabels={failed:'Transfer failure recorded',changed:'Filing confirmation is out of date',unconfirmed:'Export attempted — filing unconfirmed','not-started':'No filing confirmation', 'manual-confirmed':'Clinician-confirmed manual filing — not an API receipt'} as const;
  return <div className="rounded border bg-muted/30 p-3 space-y-3 text-sm" aria-label={ui('Saved visit status')}>
    <p>{ui(board.signed?'Signed in this app':'Note still needs signing')}</p>
    <dl className="grid gap-2 sm:grid-cols-2">
      <div><dt>{ui('Instructions awaiting review')}</dt><dd>{s.unreviewedInstructions.length} / {board.instructions.length}</dd></div>
      <div><dt>{ui('Released in portal')}</dt><dd>{board.instructions.filter(i=>i.released_to_patient).length} — {ui('Portal release does not prove the patient read it.')}</dd></div>
      <div><dt>{ui('Drafts needing source review')}</dt><dd>{s.draftReviews.length}</dd></div>
      <div><dt>{ui('Open follow-up tasks')}</dt><dd>{s.openTasks.length} · {ui('Overdue')}: {s.overdueTasks.length} · {ui('Source changed — re-link and review')}: {s.staleTasks.length}</dd></div>
    </dl>
    {board.letters.filter(l=>l.kind==='referral_letter').map(l=><div key={l.id} className="border-t pt-2">
      <p>{l.title}</p><p>{ui(l.recipient_confirmed_at?'Recipient receipt confirmed':l.provider_confirmed_at?'Delivery provider confirmation recorded; recipient receipt unknown':l.sent_at?'Transmission recorded; recipient receipt unknown':'No transmission recorded')}</p>
      <p>{ui(l.report_received_at?'Report arrived':'No report arrival recorded')} · {ui(l.acknowledged_at?'Report reviewed':'No report review recorded')}</p>
    </div>)}
    <p>{ui(filingLabels[s.filing])}{board.handoff?.destination?` — ${board.handoff.destination}`:''}</p>
    <p>{ui('Future follow-ups can remain open after documentation. No action here signs, sends, files or closes care.')}</p>
    {board.limited&&<p role="alert">{ui('More linked records remain. This board shows at most 100 in each category.')}</p>}
    <p className="text-muted-foreground">{ui('Status checked at {time}; refresh after changes.',{time:new Date(board.checkedAt).toLocaleTimeString()})}</p>
    {s.next!==null&&<Button variant="outline" disabled={disabled&&s.next!==0} onClick={()=>onStep(s.next!)}>{ui('Open next review step')}</Button>}
  </div>;
}
