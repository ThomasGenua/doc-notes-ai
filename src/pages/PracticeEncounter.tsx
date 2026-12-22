import { useUiTranslation } from '@/hooks/useUiTranslation';
import { LanguageToggle } from '@/components/LanguageToggle';
import { SampleCorrection } from '@/components/public/SampleCorrection';
import { useEffect, useReducer, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { TranscriptTurns } from '@/components/medical/TranscriptTurns';
import { SoapDiffDialog } from '@/components/medical/SoapDiffDialog';
import { profileById } from '@/lib/emrExportProfiles';
import { STAGE_LABELS } from '@/lib/finishDay';
import { INITIAL_PRACTICE, PRACTICE_KEY, PRACTICE_PATIENT, PRACTICE_NAME,
  PRACTICE_TURNS, PRACTICE_DRAFT, PRACTICE_CORRECTED, PRACTICE_PHASES,
  practiceReducer, restorePractice, practiceOutstanding } from '@/lib/practiceEncounter';

const TITLES = { identify: 'Confirm the fictional patient', review: 'Compare the draft with its source',
  sign: 'Review before signing', handoff: 'Export is not EMR filing', done: 'Finish the practice day' };

/** No auth/data/telemetry imports. Only fixed fixtures and pure presentation. */
export default function PracticeEncounter({ staticPreview = false }: { staticPreview?: boolean } = {}) {
  const ui = useUiTranslation();
  const [state, dispatch] = useReducer(practiceReducer, undefined, () => {
    if (typeof window === 'undefined') return { ...INITIAL_PRACTICE };
    try { return restorePractice(sessionStorage.getItem(PRACTICE_KEY)); }
    catch { return { ...INITIAL_PRACTICE }; }
  });
  const [storageError, setStorageError] = useState(false);
  const [contextChecked, setContextChecked] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [verified, setVerified] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { document.title = `${ui('Sample visit')} — GPTDoc`; }, [ui]);
  useEffect(() => {
    try { sessionStorage.setItem(PRACTICE_KEY, JSON.stringify(state)); setStorageError(false); }
    catch { setStorageError(true); }
  }, [state]);
  useEffect(() => { heading.current?.focus(); }, [state.phase]);
  const note = state.corrected ? PRACTICE_CORRECTED : PRACTICE_DRAFT;
  const outstanding = practiceOutstanding(state);
  const exportText = profileById('generic').format({ patientName: `${PRACTICE_NAME} (FICTIONAL)`,
    chiefComplaint: 'Fictional source-review exercise', noteText: PRACTICE_CORRECTED,
    encounterDate: '2026-08-20' });
  const restart = () => {
    dispatch('restart'); setContextChecked(false); setReviewed(false); setVerified(false); setDiffOpen(false);
  };
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b bg-amber-50 text-amber-950 p-4 shadow-sm">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div><p className="font-semibold">{ui("Practice mode · Fictional patient · Nothing saved to a chart")}</p>
            <p className="text-sm">{ui("No recording, AI calls, notifications, signatures or EMR transmission.")}</p></div>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" asChild><a href="/">{ui('Back to homepage')}</a></Button>
            <Button variant="outline" asChild><a href="/app">{ui("Pause and return to workspace")}</a></Button>
          </div>
        </div>
      </header>
      <main className="max-w-5xl mx-auto p-4 sm:p-8 space-y-6 max-sm:[&_button]:h-auto max-sm:[&_button]:min-h-10 max-sm:[&_button]:whitespace-normal">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <p className="text-sm text-muted-foreground">{ui('Guided encounter · Step {step} of 5', { step: PRACTICE_PHASES.indexOf(state.phase) + 1 })}</p>
          <Button variant="ghost" onClick={restart}>{ui("Restart practice")}</Button>
        </div>
        <h1 ref={heading} tabIndex={-1} className="text-2xl sm:text-3xl font-semibold outline-none">{ui(TITLES[state.phase])}</h1>
        {state.phase === 'identify' && <SampleCorrection />}
        <LanguageToggle showNotice />
        {storageError && <p role="alert">{ui("This browser cannot remember practice progress. You can continue, but reloading will restart the exercise.")}</p>}
        {state.phase === 'identify' && <Card><CardHeader><CardTitle>{PRACTICE_NAME} · {ui('Fictional')}</CardTitle></CardHeader>
          <CardContent className="space-y-5">
            <p>{ui('Date of birth: {dob}. This is a fixed sample, not a patient search.', { dob: PRACTICE_PATIENT.date_of_birth })}</p>
            <label className="flex items-start gap-3"><input type="checkbox" disabled={staticPreview} checked={contextChecked} onChange={e => setContextChecked(e.target.checked)} className="mt-1" />
              <span>{ui("I checked the fictional name and date of birth. A real visit needs consent before recording.")}</span></label>
            <Button disabled={!contextChecked} onClick={() => dispatch('identify')}>{ui("Load sample transcript and draft")}</Button>
          </CardContent></Card>}
        {(state.phase === 'review' || state.phase === 'sign') && <>
          <div className="grid md:grid-cols-2 gap-5">
            <Card><CardHeader><CardTitle className="text-lg">{ui("Sample transcript")}</CardTitle></CardHeader>
              <CardContent><TranscriptTurns turns={PRACTICE_TURNS} contentLanguage="en" /></CardContent></Card>
            <Card><CardHeader><CardTitle className="text-lg">{ui(state.corrected ? 'Corrected practice draft' : 'Draft with an intentional error')}</CardTitle></CardHeader>
              <CardContent><pre lang="en" translate="no" className="whitespace-pre-wrap font-sans text-sm leading-relaxed">{note}</pre></CardContent></Card>
          </div>
          {state.phase === 'review' ? <Card><CardContent className="pt-6 space-y-4">
            <p>{ui('The original English draft says “three months”; the source says “three weeks”. Review the correction before accepting it.')}</p>
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => setDiffOpen(true)}>{ui("Review correction diff")}</Button>
              <Button variant="outline" disabled={!state.corrected} onClick={() => { dispatch('undo'); setReviewed(false); }}>{ui("Undo correction")}</Button>
              <Button disabled={!state.corrected} onClick={() => dispatch('review')}>{ui("Continue to signing review")}</Button>
            </div>
          </CardContent></Card> : <Card><CardContent className="pt-6 space-y-4">
            <p>{ui("This fixed draft was not generated by an AI model. In real work, check all facts, missing information and speaker attribution — not just this one discrepancy.")}</p>
            <label className="flex items-start gap-3"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} className="mt-1" />{ui("I reviewed the corrected practice note against the displayed source.")}</label>
            <div className="flex flex-wrap gap-3"><Button disabled={!reviewed} onClick={() => dispatch('sign')}>{ui("Simulate signing — practice only")}</Button>
              <Button variant="outline" onClick={() => { dispatch('undo'); setReviewed(false); }}>{ui("Undo correction and review again")}</Button></div>
          </CardContent></Card>}
        </>}
        {state.phase === 'handoff' && <Card><CardContent className="pt-6 space-y-5">
          <p>{ui("The practice note is simulated as signed. It still needs a verified handoff. The buttons below do not copy, download, transmit or file anything.")}</p>
          <Button onClick={() => dispatch('preview')}>{ui("Preview practice export")}</Button>
          {state.previewed && <>
            <pre lang="en" translate="no" className="whitespace-pre-wrap rounded-md border p-4 bg-muted/30 font-sans text-sm">{exportText}</pre>
            <Button variant="outline" disabled={state.exported} onClick={() => dispatch('export')}>{ui("Simulate copy/export")}</Button>
          </>}
          {state.exported && <div className="space-y-4" role="status">
            <p>{ui('Export simulated. Still not confirmed in the EMR.')}</p>
            <p>{ui("In real work, open the correct patient and encounter in your EMR, paste or import, save, then verify the filed note before confirming here.")}</p>
            <label className="flex items-start gap-3"><input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} className="mt-1" />{ui("I understand that filing must be verified in the destination EMR. Here, that verification is only simulated.")}</label>
            <Button disabled={!verified} onClick={() => dispatch('confirm')}>{ui("Simulate EMR filing confirmation")}</Button>
          </div>}
        </CardContent></Card>}
        {state.phase === 'done' && <Card><CardHeader><CardTitle>{ui("Practice complete")}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p>{ui("You checked identity and consent, corrected the source discrepancy, reviewed the diff, simulated signing, and distinguished export from confirmed EMR filing.")}</p>
            <p>{ui("No real encounter was created, signed or marked finished. Your real setup progress and pilot metrics are unchanged.")}</p>
            <div className="flex flex-wrap gap-3"><Button asChild><a href="/app">{ui("Return to workspace")}</a></Button>
              <Button variant="outline" onClick={restart}>{ui("Replay practice")}</Button></div>
          </CardContent></Card>}
        {state.phase !== 'identify' && <aside className="border rounded-lg p-4 space-y-2" aria-label={ui("Practice finish-day status")}>
          <h2 className="font-semibold">{ui("Practice finish-day status")}</h2>
          <p>{outstanding.length ? outstanding.map(row => ui(STAGE_LABELS[row.stage])).join(', ') : ui('No outstanding work in this fictional encounter.')}</p>
          <p className="text-xs text-muted-foreground">{ui("Uses the same status rules as the real worklist, with fictional data only.")}</p>
        </aside>}
        <footer className="space-y-2 border-t pt-4 text-sm text-muted-foreground">
          <p>{ui('The fictional transcript and note stay in English so you can compare the original source.')}</p>
          <p>{ui("Only tutorial progress is kept in this tab until you close it. It is not a clinician competency check or permission to sign real notes.")}</p>
        </footer>
      </main>
      <SoapDiffDialog open={diffOpen} onOpenChange={setDiffOpen} previous={PRACTICE_DRAFT} next={PRACTICE_CORRECTED}
        title={ui("Practice correction diff · Fictional")} keepLabel={ui("Accept practice correction")}
        onKeepNew={() => { dispatch('correct'); setDiffOpen(false); }} onRevert={() => { dispatch('undo'); setDiffOpen(false); setReviewed(false); }} />
    </div>
  );
}
