import type {EncounterBoard} from './encounterWork';

/** These are workflow observations, never a clinical completeness score. */
export function visitCompletion(board: EncounterBoard) {
  const openTasks=board.tasks.filter(t=>!['completed','cancelled'].includes(t.status));
  const staleTasks=openTasks.filter(t=>t.source_changed);
  const overdueTasks=openTasks.filter(t=>t.due_date&&t.due_date.slice(0,10)<board.today);
  const referralLetters=board.letters.filter(l=>l.kind==='referral_letter');
  const outstandingReferrals=referralLetters.filter(l=>!l.acknowledged_at);
  const h=board.handoff;
  const filing=h?.failure_code?'failed':h?.status==='export_confirmed'&&h.confirmed_at?
    (h.matches_current?'manual-confirmed':'changed'):h?.status==='export_attempted'?'unconfirmed':'not-started';
  const draftReviews=board.drafts.filter(d=>d.review!=='current');
  const unreviewedInstructions=board.instructions.filter(i=>!i.reviewed);
  const next=!board.signed?0:unreviewedInstructions.length?1:draftReviews.some(d=>d.kind==='letter')?2:staleTasks.length?3:filing!=='manual-confirmed'?4:null;
  return {openTasks,staleTasks,overdueTasks,outstandingReferrals,filing,draftReviews,unreviewedInstructions,next};
}

/** Refuse an old API or wrong-chart response rather than showing empty success. */
export function isVisitBoard(value: unknown,noteId:string,patientId:string):value is EncounterBoard {
  const b=value as EncounterBoard|null;
  return !!b&&b.noteId===noteId&&b.patientId===patientId&&b.liveEmr===false&&typeof b.signed==='boolean'&&
    Number.isInteger(b.noteVersion)&&typeof b.limited==='boolean'&&typeof b.today==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(b.today)&&
    typeof b.checkedAt==='string'&&Number.isFinite(Date.parse(b.checkedAt))&&
    ['agenda','drafts','letters','instructions','packets','tasks'].every(k=>Array.isArray(b[k as keyof EncounterBoard]))&&
    (b.handoff===null||(typeof b.handoff==='object'&&typeof b.handoff?.matches_current==='boolean'));
}
