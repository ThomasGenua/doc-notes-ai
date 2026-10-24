import { ArrowLeft, Clock, FileText, Stethoscope, UserRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Patient, PatientNote } from "@/types/medical";

const STATUS: Record<string, string> = { draft: "Draft", pending_review: "Needs review", approved: "Finalized", rejected: "Needs changes" };

export function V1PatientDetailView({ patient, notes, onBack, onStartConsultation, onOpenNote }: { patient: Patient; notes: PatientNote[]; onBack: () => void; onStartConsultation: (patient: Patient) => void; onOpenNote: (note: PatientNote) => void }) {
  const history = notes.filter((note) => note.patientId === patient.id).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  return <div className="flex-1 overflow-y-auto p-4 md:p-8"><div className="mx-auto max-w-4xl space-y-6">
    <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="mr-2 h-4 w-4" />Patients</Button>
    <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between"><div className="flex min-w-0 items-center gap-4"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><UserRound className="h-5 w-5" /></span><div><h1 className="text-2xl font-semibold">{patient.firstName} {patient.lastName}</h1><p className="mt-1 text-sm text-muted-foreground">GPTDoc reference · ID ending {patient.id.slice(-8)}</p></div></div><Button variant="medical" onClick={() => onStartConsultation(patient)}><Stethoscope className="mr-2 h-4 w-4" />Start consultation</Button></div>
    <section aria-labelledby="patient-history-heading"><h2 id="patient-history-heading" className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">GPTDoc consultation history</h2>{history.length ? <div className="divide-y rounded-xl border border-border bg-card">{history.map((note) => <button key={note.id} type="button" onClick={() => onOpenNote(note)} className="flex w-full items-start gap-3 p-4 text-left hover:bg-muted/30"><FileText className="mt-1 h-4 w-4 shrink-0 text-primary" /><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="truncate font-medium">{note.chiefComplaint || "Clinical consultation"}</span><Badge variant="secondary">{STATUS[note.status || "approved"]}</Badge></span><span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><Clock className="h-3 w-3" />{note.updatedAt.toLocaleString()}</span></span></button>)}</div> : <div className="rounded-xl border border-dashed border-border p-10 text-center"><FileText className="mx-auto h-8 w-8 text-muted-foreground" /><h3 className="mt-3 font-medium">No GPTDoc consultations yet</h3><p className="mt-1 text-sm text-muted-foreground">Notes created for this patient will appear here.</p></div>}</section>
    <p className="text-xs text-muted-foreground">This is not a complete medical chart. Consult the official EMR for the full patient record.</p>
  </div></div>;
}
