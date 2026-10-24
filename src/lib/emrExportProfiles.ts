/**
 * How a signed note leaves for the clinic's actual EMR.
 *
 * There is no interface here — OSCAR Pro, PS Suite, Accuro and Med Access all
 * require vendor onboarding this product does not have. What a profile can
 * honestly do is format the note the way that EMR's progress-note convention
 * expects, name the file so the clinic's filing habit recognizes it, and spell
 * out the filing steps so "exported" means the same thing every time. The
 * handoff itself stays on the emr_handoffs ledger: attempt, then confirm.
 */

import type { NoteAddendum } from '@/lib/addenda';
import { addendaPlainText } from '@/lib/noteAddendaText';

export interface EmrExportNote {
  patientName: string;
  chiefComplaint: string;
  noteText: string;
  /** ISO date of the encounter. */
  encounterDate: string;
  physicianName?: string;
  /**
   * Corrections written after signing. They go after the signed text, dated and
   * with their reasons: a copy filed without them is a copy of a note that was
   * later corrected, and nothing in it says so.
   */
  addenda?: readonly NoteAddendum[];
}

export interface EmrExportProfile {
  id: 'oscar' | 'ps-suite' | 'accuro' | 'med-access' | 'generic';
  label: string;
  /** The destination string recorded on the handoff ledger. */
  destination: string;
  format(note: EmrExportNote): string;
  fileName(note: EmrExportNote): string;
  /** Filing steps inside that EMR, shown next to the copy button. */
  instructions: string[];
}

function safeName(name: string): string {
  return (name.trim() || 'patient').replace(/[^A-Za-z0-9-]+/g, '_').slice(0, 40);
}

function header(note: EmrExportNote, lines: string[]): string {
  const addenda = addendaPlainText(note.addenda);
  return [
    ...lines,
    '',
    note.noteText.trim(),
    ...(addenda ? ['', addenda] : []),
    '',
    '--',
    'Documented with ambient scribing; reviewed and approved by the clinician.',
  ].join('\n');
}

export const EMR_EXPORT_PROFILES: EmrExportProfile[] = [
  {
    id: 'oscar',
    label: 'OSCAR Pro',
    destination: 'OSCAR Pro',
    format: (note) =>
      header(note, [
        `Encounter note — ${note.encounterDate}`,
        `Patient: ${note.patientName}`,
        `Reason: ${note.chiefComplaint}`,
      ]),
    fileName: (note) => `${safeName(note.patientName)}_${note.encounterDate}_encounter.txt`,
    instructions: [
      'Open the patient\'s eChart and start a new encounter note (Casemgmt).',
      'Paste the copied note into the note body.',
      'Sign and save the encounter, then verify it appears in the encounter list.',
      'Return here and record the export, then confirm once verified.',
    ],
  },
  {
    id: 'ps-suite',
    label: 'TELUS PS Suite',
    destination: 'PS Suite',
    format: (note) =>
      header(note, [
        `Progress note — ${note.encounterDate}`,
        `Patient: ${note.patientName}`,
        `Presenting issue: ${note.chiefComplaint}`,
      ]),
    fileName: (note) => `${safeName(note.patientName)}_${note.encounterDate}_progress.txt`,
    instructions: [
      'Open the patient chart and insert a new progress note.',
      'Paste the copied note; keep the visit date as the encounter date above.',
      'Sign the note so it locks into the record.',
      'Return here and record the export, then confirm once verified.',
    ],
  },
  {
    id: 'accuro',
    label: 'QHR Accuro',
    destination: 'Accuro',
    format: (note) =>
      header(note, [
        `Clinical note — ${note.encounterDate}`,
        `Patient: ${note.patientName}`,
        `Chief complaint: ${note.chiefComplaint}`,
      ]),
    fileName: (note) => `${safeName(note.patientName)}_${note.encounterDate}_clinical.txt`,
    instructions: [
      'Open the patient in the EMR section and add a new clinical note.',
      'Paste the copied note into the body.',
      'Set the encounter date to match, then sign/lock the note.',
      'Return here and record the export, then confirm once verified.',
    ],
  },
  {
    id: 'med-access',
    label: 'TELUS Med Access',
    destination: 'Med Access',
    format: (note) =>
      header(note, [
        `Visit note — ${note.encounterDate}`,
        `Patient: ${note.patientName}`,
        `Reason for visit: ${note.chiefComplaint}`,
      ]),
    fileName: (note) => `${safeName(note.patientName)}_${note.encounterDate}_visit.txt`,
    instructions: [
      'Open the patient\'s chart and create a new visit note.',
      'Paste the copied note into the visit template body.',
      'Complete/sign the visit so it files to the chart.',
      'Return here and record the export, then confirm once verified.',
    ],
  },
  {
    id: 'generic',
    label: 'Other EMR (plain text)',
    destination: 'clinic EMR',
    format: (note) =>
      header(note, [
        `Encounter — ${note.encounterDate}`,
        `Patient: ${note.patientName}`,
        `Chief complaint: ${note.chiefComplaint}`,
      ]),
    fileName: (note) => `${safeName(note.patientName)}_${note.encounterDate}_note.txt`,
    instructions: [
      'Open the patient\'s chart in your EMR and start a new note for this visit date.',
      'Paste the copied text, then sign or lock the note per your EMR\'s workflow.',
      'Return here and record the export, then confirm once verified.',
    ],
  },
];

const GENERIC_PROFILE: EmrExportProfile = EMR_EXPORT_PROFILES[4]!;

export function profileById(id: string | null | undefined): EmrExportProfile {
  return EMR_EXPORT_PROFILES.find((p) => p.id === id) ?? GENERIC_PROFILE;
}

/**
 * The clinic's EMR choice. A practice setting, not PHI; it survives sign-out
 * on purpose so the next export defaults to the same EMR.
 */
const PROFILE_KEY = 'gptdoc.emrExportProfile';

export function loadPreferredProfileId(): EmrExportProfile['id'] {
  const raw = localStorage.getItem(PROFILE_KEY);
  return EMR_EXPORT_PROFILES.some((p) => p.id === raw) ? (raw as EmrExportProfile['id']) : 'generic';
}

export function savePreferredProfileId(id: EmrExportProfile['id']): void {
  localStorage.setItem(PROFILE_KEY, id);
}

/**
 * Plain text a clinician can paste into the EMR they already use.
 * The letter body is copied unchanged. Nothing here is transmitted.
 */
export function formatChartLetterForEmr(
  profile: EmrExportProfile,
  letter: { patientName: string; title: string; text: string; date: string },
): string {
  return [
    profile.label,
    `Patient: ${letter.patientName}`,
    `Document: ${letter.title}`,
    `Date: ${letter.date}`,
    '',
    letter.text.trim(),
    '',
    '--',
    `Plain text for pasting into ${profile.destination}. Copying this did not transmit it.`,
  ].join('\n');
}
