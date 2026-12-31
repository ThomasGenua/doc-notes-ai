const reads=new Set(['list','read','prepare','patients','candidates','sources','source','context','note-context','portal-options','prechart-queue','history','timeline','review-queue','prior-list','prior-read','board','encounter-packs','encounter-pack']);

/** Budget by operation cost, not by HTTP method. Global auth limits still apply. */
export function connectedRateBucket(group:string,action:string):'autosave'|'read'|'workflow' {
  if(group==='research'&&action==='review-history')return 'read';
  if((group==='clinic-outcomes'&&action==='alerts')||(group==='continuity'&&['brief-source','course','chart-review','chart-impact','workload','safety-inbox','result-checks','result-comparison','referral-queue','referral-documents','referral-report','measurement-window'].includes(action)))return 'read';
  if(group==='postvisit'&&action==='delivery')return 'read';
  if(group==='ohip')return ['open','service-evidence','fee-probe','fee-impact','impact-evidence','preview','books','deposits','period','corrections','recovery','remittance-lines','payments','payment'].includes(action)?'read':'workflow';
  if(group==='paperwork')return ['preview','verify'].includes(action)?'read':'workflow';
  if((group==='result-communication'&&action==='callback-prepare')||(group==='visit-scan'&&action==='verify'))return 'read';
  if((group==='visit-booking'&&action==='mine')||(group==='coverage-paperwork'&&['draft-status','draft-load'].includes(action))||(group==='visit-documents'&&['list','ground-check'].includes(action))||(group==='research-deep'&&['canadian-index','odb-badges','thread-list','collection-list'].includes(action)))return 'read';
  if((group==='pdf'&&action==='save-draft')||(['conversations','document-messages','document-intake'].includes(group)&&action==='save')||(group==='document-intake'&&action==='position'))return 'autosave';
  // These two PDF actions only read draft metadata/history. Unlike inspection,
  // preview, export and reexport, they do not parse or render PDF bytes.
  if(reads.has(action)||(group==='pdf'&&['drafts','open-draft'].includes(action)))return 'read';
  return 'workflow';
}
