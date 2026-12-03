import { DEMO_PRACTICE_PATIENT, DEMO_TRANSCRIPT_TURNS } from './demo/fixtures';
import { normalizeTurns } from './scribe';
import { buildFinishDay } from './finishDay';
import { sampleDuration } from './sampleDuration';

export const PRACTICE_KEY = 'gptdoc.practice-encounter.v1';
export const PRACTICE_PATIENT = DEMO_PRACTICE_PATIENT;
export const PRACTICE_NAME = `${PRACTICE_PATIENT.first_name} ${PRACTICE_PATIENT.last_name}`;
export const PRACTICE_TURNS = normalizeTurns(DEMO_TRANSCRIPT_TURNS.slice(0, -1));
export const PRACTICE_DRAFT = `FICTIONAL PRACTICE — NOT A CLINICAL RECORD

SUBJECTIVE:
Chest tightness on walking uphill for ${sampleDuration.draft}, settling after a few minutes. Never at rest. Companion reports shortness of breath on stairs.

OBJECTIVE:
Blood pressure and heart examination proposed; no findings documented in the sample transcript.

ASSESSMENT:
No diagnosis stated in the sample transcript.

PLAN:
Clinician states they would like to order an ECG today. No order has been placed in this practice exercise.`;
export const PRACTICE_CORRECTED = PRACTICE_DRAFT.replace(sampleDuration.draft, sampleDuration.corrected);

export const PRACTICE_PHASES = ['identify', 'review', 'sign', 'handoff', 'done'] as const;
export type PracticePhase = typeof PRACTICE_PHASES[number];
export interface PracticeState {
  version: 1;
  phase: PracticePhase;
  corrected: boolean;
  previewed: boolean;
  exported: boolean;
}
export const INITIAL_PRACTICE: PracticeState = {
  version: 1, phase: 'identify', corrected: false, previewed: false, exported: false,
};
export type PracticeAction = 'identify' | 'correct' | 'undo' | 'review' | 'sign' | 'preview' | 'export' | 'confirm' | 'restart';

/** These are tutorial actions, never note mutations or authorization claims. */
export function practiceReducer(state: PracticeState, action: PracticeAction): PracticeState {
  if (action === 'restart') return { ...INITIAL_PRACTICE };
  if (action === 'identify' && state.phase === 'identify') return { ...state, phase: 'review' };
  if (action === 'correct' && state.phase === 'review') return { ...state, corrected: true };
  if (action === 'undo' && ['review', 'sign'].includes(state.phase)) return { ...INITIAL_PRACTICE, phase: 'review' };
  if (action === 'review' && state.phase === 'review' && state.corrected) return { ...state, phase: 'sign' };
  if (action === 'sign' && state.phase === 'sign' && state.corrected) return { ...state, phase: 'handoff' };
  if (action === 'preview' && state.phase === 'handoff') return { ...state, previewed: true };
  if (action === 'export' && state.phase === 'handoff' && state.previewed) return { ...state, exported: true };
  if (action === 'confirm' && state.phase === 'handoff' && state.exported) return { ...state, phase: 'done' };
  return state;
}

/** Only bounded progress flags enter sessionStorage. Never note text or chart IDs. */
export function restorePractice(raw: string | null): PracticeState {
  try {
    const value = JSON.parse(raw ?? 'null') as Partial<PracticeState> | null;
    if (value?.version !== 1 || !PRACTICE_PHASES.includes(value.phase as PracticePhase)) return { ...INITIAL_PRACTICE };
    const phase = value.phase as PracticePhase;
    if ([value.corrected, value.previewed, value.exported].some(flag => typeof flag !== 'boolean')) return { ...INITIAL_PRACTICE };
    if (phase === 'identify' && value.corrected) return { ...INITIAL_PRACTICE };
    if (['identify', 'review', 'sign'].includes(phase) && (value.previewed || value.exported)) return { ...INITIAL_PRACTICE };
    if (['sign', 'handoff', 'done'].includes(phase) && value.corrected !== true) return { ...INITIAL_PRACTICE };
    if (value.exported && !value.previewed) return { ...INITIAL_PRACTICE };
    if (phase === 'done' && value.exported !== true) return { ...INITIAL_PRACTICE };
    return { version: 1, phase, corrected: value.corrected === true,
      previewed: value.previewed === true, exported: value.exported === true };
  } catch { return { ...INITIAL_PRACTICE }; }
}

/** The real finish-day classifier, fed synthetic rows only. */
export function practiceOutstanding(state: PracticeState) {
  const stamp = '2026-08-20T16:00:00.000Z';
  return buildFinishDay({ day: new Date(stamp), now: new Date(stamp),
    appointments: [], drafts: [], recordings: [],
    notes: [{ id: 'practice-note', patient_id: PRACTICE_PATIENT.id, patient_name: PRACTICE_NAME,
      appointment_id: null, status: ['handoff', 'done'].includes(state.phase) ? 'approved' : 'draft',
      created_at: stamp, updated_at: stamp, version: 1 }],
    handoffs: state.phase === 'done' ? [{ note_id: 'practice-note', status: 'export_confirmed' }] : [],
  });
}
