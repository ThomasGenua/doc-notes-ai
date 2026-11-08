import { inEnglish, type Translate } from './uiMessages';
/**
 * Unsaved edits to a note.
 *
 * Nothing saved a note until the clinician pressed Save, so a tab that died
 * during review took every edit with it — and review is where a scribe-drafted
 * note actually becomes correct, so it is the work worth the most.
 *
 * The obvious fix is to write the note itself on a timer, and it is the wrong
 * one. `snapshot_patient_note_revision()` writes a full row snapshot on every
 * UPDATE, so a twenty-minute review would leave several hundred entries in a
 * history that exists for somebody to read. The draft goes to its own table
 * and `patient_notes` is written only when the clinician saves.
 */

/**
 * How long the editor waits after the last keystroke.
 *
 * Long enough that ordinary typing does not produce a request per word, short
 * enough that what is lost to a crash is a sentence rather than a paragraph.
 */
export const AUTOSAVE_DELAY_MS = 3_000;

export type SaveState = 'clean' | 'unsaved' | 'saving' | 'saved' | 'failed';

export interface DraftFields {
  chiefComplaint: string;
  notes: string;
  transcript: string;
}

/** Database nullable text and untouched empty inputs represent the same draft. */
export function noteDraftFields(note?: Partial<Record<keyof DraftFields, string | null>> | null): DraftFields {
  return { chiefComplaint: note?.chiefComplaint ?? '', notes: note?.notes ?? '', transcript: note?.transcript ?? '' };
}

export interface StoredDraft extends DraftFields {
  noteId: string;
  baseVersion: number | null;
  updatedAt: string;
}

/** Whether two sets of note text differ in any field the editor writes. */
export function draftsDiffer(a: DraftFields, b: DraftFields): boolean {
  return (
    a.chiefComplaint !== b.chiefComplaint ||
    a.notes !== b.notes ||
    a.transcript !== b.transcript
  );
}

/**
 * Whether the editor should write a draft right now.
 *
 * A signed note is immutable, so there is nothing to draft. A new note has no
 * row to hang a draft from — `note_drafts.note_id` references `patient_notes`,
 * and autosaving one would mean creating the note first, which is the
 * clinician's decision to make rather than a timer's.
 */
export function shouldAutosave(args: {
  noteId: string | null;
  locked: boolean;
  isNew: boolean;
  saving: boolean;
  dirty: boolean;
}): boolean {
  if (!args.noteId || args.isNew) return false;
  if (args.locked) return false;
  if (args.saving) return false;
  return args.dirty;
}

/**
 * Whether a draft found on the next visit is worth offering back.
 *
 * A draft matching the note is one that was saved through, or written and then
 * undone. Offering it asks the clinician to choose between two identical
 * texts, which teaches them to dismiss the prompt without reading it — and
 * that is how the one that mattered gets dismissed too.
 */
export function isDraftWorthRestoring(draft: StoredDraft, note: DraftFields): boolean {
  return draftsDiffer(draft, note);
}

/**
 * Whether the note moved on underneath the draft.
 *
 * The draft was written against one version of the note. If the row has since
 * been saved from somewhere else, restoring silently would put those edits
 * back over the top of whatever moved it.
 */
export function draftIsStale(draft: StoredDraft, noteVersion: number | null): boolean {
  if (draft.baseVersion == null || noteVersion == null) return false;
  return noteVersion !== draft.baseVersion;
}

/**
 * What the indicator should say once it is known whether the form still differs
 * from what was last saved.
 *
 * 'unsaved' is set the moment a difference is seen, and the timer that would
 * write it is cancelled by the very next render if the difference is gone. When
 * a note is opened, the saved baseline is set immediately while the form takes
 * the note's text a render later, so the first render compares a stale empty
 * form against the note, sees a difference that does not exist, and marks it
 * unsaved — and nothing ever cleared it. A difference that has gone is no
 * longer unsaved work.
 */
export function settleSaveState(state: SaveState, dirty: boolean): SaveState {
  return state === 'unsaved' && !dirty ? 'clean' : state;
}

/** `ui` translates the status for the screen; it defaults to English. */
export function describeSaveState(state: SaveState, ui: Translate = inEnglish): string {
  switch (state) {
    case 'unsaved':
      return ui('Unsaved changes');
    case 'saving':
      return ui('Saving…');
    case 'saved':
      return ui('Draft saved');
    case 'failed':
      // Named as a failure to keep, not a failure to save: the text is still on
      // screen, and the clinician needs to know it would not survive a crash.
      return ui('Not saved — this would be lost if the tab closes');
    case 'clean':
    default:
      return '';
  }
}
