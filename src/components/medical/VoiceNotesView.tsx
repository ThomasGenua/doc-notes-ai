import { VoiceNoteGenerator } from "./VoiceNoteGenerator";
import type { Patient } from "@/types/medical";
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { EmrIntegrationReadiness } from './EmrIntegrationReadiness';

interface VoiceNotesViewProps {
  patients?: Patient[];
  appointmentId?: string;
  appointmentPatient?: string | null;
  appointmentType?: string | null;
  onReleaseEncounter?: () => void;
  /** A note was attached from the scribe; the shell refreshes its list. */
  onAttached?: (noteId: string) => void;
  /** Open a saved note by id, for a visit that was already attached. */
  onOpenNote?: (noteId: string) => void;
  patientContext?: {
    id?: string;
    name?: string;
    age?: number;
    allergies?: string[];
    medications?: string[];
    problems?: string[];
  };
}

export function VoiceNotesView({ patients = [], appointmentId, appointmentPatient, appointmentType, patientContext, onReleaseEncounter, onAttached, onOpenNote }: VoiceNotesViewProps) {
  const ui = useUiTranslation();
  return (
    // On a phone the heading, its description and the EMR check scroll away
    // with the page. Pinned above the scribe they took about half the screen,
    // with the recording controls in what was left — during a visit, which is
    // when a phone is used for this. From md up there is room, and they stay.
    <div className="flex flex-col h-full animate-fade-in overflow-y-auto md:overflow-hidden">
      <div className="p-4 md:p-6 border-b border-border">
        <h1 className="text-xl font-semibold">{ui("Voice-to-Note Generator")}</h1>
        <p className="text-sm text-muted-foreground">
          {ui("Record clinical encounters and convert them to structured SOAP notes with AI. The transcript and recording are saved with the note so it can be checked against what was said.")}
        </p>
        <EmrIntegrationReadiness />
      </div>
      <div className="p-4 md:p-6 md:flex-1 md:overflow-y-auto">
        <div className="max-w-3xl mx-auto">
          <VoiceNoteGenerator
            patients={patients}
            appointmentId={appointmentId}
            appointmentPatient={appointmentPatient}
            appointmentType={appointmentType}
            patientContext={patientContext}
            onReleaseEncounter={onReleaseEncounter}
            onAttached={onAttached}
            onOpenNote={onOpenNote}
          />
        </div>
      </div>
    </div>
  );
}
