import { Clock, FileText, History, Mic, Stethoscope } from "lucide-react";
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
  patientContext,
  onReleaseEncounter,
  onOpenNote,
  onHistoryChanged,
  onOpenAssistant,
  onWorkspaceContext,
  onStartNewConsultation,
}: V1ConsultationsViewProps) {
  const [newOpen, setNewOpen] = useState(false);
  const history = notes
    .filter((note) => Boolean(note.appointmentId || note.transcript || note.audioPath || note.notes))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

  return (
    <div className="flex h-full min-h-0 flex-col animate-fade-in">
      <Tabs defaultValue="consultation" className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2 md:px-6">
          <h1 className="text-lg font-semibold">Consultations</h1>
          <div className="flex flex-wrap items-center gap-2">
            {onStartNewConsultation && (
              <Button type="button" variant="medical" size="sm" className="gap-2" onClick={() => setNewOpen(true)}>
                <Mic className="h-4 w-4" />
                Start Consultation
              </Button>
            )}
            {onOpenAssistant && (
              <Button type="button" variant="outline" size="sm" className="gap-2" onClick={onOpenAssistant}>
                AI Assistant
              </Button>
            )}
            <TabsList className="h-9">
              <TabsTrigger value="consultation" className="gap-2">
                <Mic className="h-4 w-4" />
                Consultation
              </TabsTrigger>
              <TabsTrigger value="history" className="gap-2">
                <History className="h-4 w-4" />
                History
              </TabsTrigger>
            </TabsList>
          </div>
        </div>

        <TabsContent
          value="consultation"
          className="mt-0 min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-24 pt-3 data-[state=inactive]:hidden md:px-6 md:pb-28"
        >
          <div className="mx-auto max-w-4xl pb-8">
            <VoiceNoteGenerator
              patients={patients}
              appointmentId={appointmentId}
              patientContext={patientContext}
              onReleaseEncounter={onReleaseEncounter}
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
              <div className="rounded-xl border border-dashed border-border p-10 text-center">
                <Stethoscope className="mx-auto h-8 w-8 text-muted-foreground" />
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
                    className="flex w-full items-start gap-4 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/30 hover:bg-muted/30"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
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