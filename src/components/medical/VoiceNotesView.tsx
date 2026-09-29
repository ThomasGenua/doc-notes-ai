import { VoiceNoteGenerator } from "./VoiceNoteGenerator";
import type { Patient } from "@/types/medical";
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { EmrIntegrationReadiness } from './EmrIntegrationReadiness';

interface VoiceNotesViewProps {
  patients?: Patient[];
  appointmentId?: string;
  appointmentPatient?: string | null;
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

export function VoiceNotesView({ patients = [], appointmentId, appointmentPatient, patientContext, onReleaseEncounter, onAttached, onOpenNote }: VoiceNotesViewProps) {
  const ui = useUiTranslation();
  return (
    <div className="flex flex-col h-full animate-fade-in">
      <div className="p-4 md:p-6 border-b border-border">
        <h1 className="text-xl font-semibold">{ui("Voice-to-Note Generator")}</h1>
        <p className="text-sm text-muted-foreground">
          {ui("Record clinical encounters and convert them to structured SOAP notes with AI. The transcript and recording are saved with the note so it can be checked against what was said.")}
        </p>
        <EmrIntegrationReadiness />
      </div>
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        <div className="max-w-3xl mx-auto">
          <VoiceNoteGenerator
            patients={patients}
            appointmentId={appointmentId}
            appointmentPatient={appointmentPatient}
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
