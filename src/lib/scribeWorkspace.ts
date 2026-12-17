import type { ScribePreferences } from '@/hooks/useScribePreferences';
import type { TemplateSection, TranscriptTurn } from '@/types/medical';
import type { GroundingCheckpoint } from './groundingCheckpoint';
import type {SpeakerFork,PreviousSpeakerDraft} from './speakerCorrection';

export type ScribeCaptureMode = 'ambient' | 'dictate';
export interface VisitContextSource {
  label: string;
  kind: 'lab' | 'document' | 'note' | 'other';
  excerpt: string;
}
export interface VisitContextData {
  scratchpad: string;
  sources: VisitContextSource[];
}

export interface ScribeWorkspacePayload {
  markers?: import('./visitMarkers').VisitMarker[];
  speakerFork?: SpeakerFork|null;
  previousSpeakerDrafts?: PreviousSpeakerDraft[];
  intakeSelection?: { id: string; appointmentId: string; hash: string; fields: Array<'concerns'|'timeline'|'medications'|'allergies'|'changes'|'questions'> } | null;
  captureMode?: ScribeCaptureMode;
  visitContext?: VisitContextData | null;
  transcript: string;
  note: string;
  aiDraft: string;
  turns: TranscriptTurn[];
  preferences: ScribePreferences;
  sections: readonly TemplateSection[];
  /** Optional on older workspaces. null means the selected template/built-in shape. */
  problemVisit?: string[] | null;
  templateName: string | null;
  isDraft: boolean;
  lockedSections: string[];
  includedRecordingIds: string[];
  /**
   * How many leading segments of each included recording are in the transcript.
   * Later captures append to the same recording, so "included" alone cannot say
   * whether the audio after the first capture was ever transcribed. Absent on
   * workspaces saved before it existed, which meant every segment.
   */
  includedSegments?: Record<string, number>;
  review: GroundingCheckpoint | null;
  // Locks identify reviewed text, not an AI assertion of clinical correctness.
}
export interface ScribeWorkspace {
  id: string;
  patient_id: string;
  appointment_id: string | null;
  owner_session: string;
  version: number;
  state: 'active' | 'attached' | 'discarded';
  payload: ScribeWorkspacePayload;
  note_id: string | null;
  updated_at: string;
}

export function workspaceSignature(value: ScribeWorkspacePayload): string {
  return JSON.stringify(value);
}
