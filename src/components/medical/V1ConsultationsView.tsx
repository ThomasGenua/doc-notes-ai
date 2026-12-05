import { Clock, FileText, History, Mic, Stethoscope } from "lucide-react";
import { WorkspaceTitle } from "./WorkspaceTitle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Patient, PatientNote } from "@/types/medical";
import { VoiceNoteGenerator } from "./VoiceNoteGenerator";
import { NewConsultationDialog } from "./NewConsultationDialog";
import { useState } from "react";

interface V1ConsultationsViewProps {
  patients: Patient[];
  notes: PatientNote[];
  appointmentId?: string;
  encounterId?: string;
  onReleaseEncounter: () => void;
  onOpenNote: (note: PatientNote) => void;
  onHistoryChanged: (noteId: string) => boolean | void | Promise<boolean | void>;
  onOpenAssistant?: () => void;
  onWorkspaceContext?: (ctx: {
    transcript: string;
    clinicalNote: string;
    patientId: string | null;
    patientName: string | null;
  }) => void;
  onStartNewConsultation?: (patient: {
    id: string;
    firstName: string;
    lastName: string;
    externalReference?: string;
  }) => void;
  patientContext?: {
    id?: string;
    name?: string;
    age?: number;
    allergies?: string[];
    medications?: string[];
    problems?: string[];
    externalReference?: string;
  };
}

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  pending_review: "Needs review",
  approved: "Finalized",
  rejected: "Needs changes",
};

export function V1ConsultationsView({
  patients,
  notes,
  appointmentId,
  encounterId,
  patientContext,
  onReleaseEncounter,
  onOpenNote,
  onHistoryChanged,
  onOpenAssistant,
  onWorkspaceContext,
  onStartNewConsultation,
}: V1ConsultationsViewProps) {
  const [newOpen, setNewOpen] = useState(false);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const history = notes
    .filter((note) => Boolean(note.appointmentId || note.transcript || note.audioPath || note.notes))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Tabs defaultValue="consultation" className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-card/80 px-4 py-3 md:px-6">
          <WorkspaceTitle icon={Stethoscope} tone="tone-mint" title="Consultations" />
          <div className="flex flex-wrap items-center gap-2">
            {onOpenAssistant && (
              <Button type="button" variant="outline" size="sm" className="gap-2" onClick={onOpenAssistant}>
                AI Assistant
              </Button>
            )}
            <TabsList>
              <TabsTrigger value="consultation" className="gap-2">
                <Mic className="h-4 w-4" />
                Consultation
              </TabsTrigger>
              <TabsTrigger value="history" disabled={recordingBusy} className="gap-2">
                <History className="h-4 w-4" />
                History
              </TabsTrigger>
            </TabsList>
          </div>
        </div>

        <TabsContent
          value="consultation"
          forceMount
          className="mt-0 min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-24 pt-3 data-[state=inactive]:hidden md:px-6 md:pb-28"
        >
          <div className="mx-auto max-w-4xl pb-8">
            <VoiceNoteGenerator
              key={encounterId ?? patientContext?.id ?? 'unbound'}
              patients={patients}
              appointmentId={appointmentId}
              encounterId={encounterId}
              patientContext={patientContext}
              onReleaseEncounter={onReleaseEncounter}
              onRecordingBusy={setRecordingBusy}
              onAttached={onHistoryChanged}
              onWorkspaceContext={onWorkspaceContext}
              onRequestNewConsultation={onStartNewConsultation ? (() => setNewOpen(true)) : undefined}
            />
          </div>
        </TabsContent>

        <TabsContent
          value="history"
          className="mt-0 min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-24 pt-3 data-[state=inactive]:hidden md:px-6 md:pb-28"
        >
          <div className="mx-auto max-w-4xl space-y-3 pb-8">
            {history.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-input bg-card p-8 text-center">
                <span className="empty-illustration"><Stethoscope className="size-7" /></span>
                <h2 className="mt-3 font-medium">No consultation history yet</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Saved consultations with a transcript or clinical note will appear here.
                </p>
              </div>
            ) : (
              history.map((note) => {
                const patient = patients.find((p) => p.id === note.patientId);
                const ref = patient?.externalReference;
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => onOpenNote(note)}
                    className="flex w-full items-start gap-4 rounded-2xl border bg-card p-4 text-left shadow-card transition-colors hover:border-primary/30 hover:bg-muted/30"
                  >
                    <span className="icon-chip tone-mint size-10">
                      <FileText className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium">Consultation</span>
                        <Badge variant="secondary">{STATUS_LABEL[note.status || "approved"]}</Badge>
                      </span>
                      <span className="mt-1 block truncate text-sm text-muted-foreground">
                        {ref ? `Patient ref: ${ref}` : note.patientName}
                        {note.notes ? " · SOAP note available" : ""}
                      </span>
                      <span className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        {note.updatedAt.toLocaleString()}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </TabsContent>
      </Tabs>

      {onStartNewConsultation && (
        <NewConsultationDialog open={newOpen} onOpenChange={setNewOpen} onStarted={onStartNewConsultation} />
      )}
    </div>
  );
}
