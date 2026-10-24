import { useMemo, useState } from "react";
import { FileText, Plus, Search, Stethoscope, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Patient, PatientNote } from "@/types/medical";

interface V1PatientsViewProps {
  patients: Patient[];
  notes: PatientNote[];
  onSelectPatient: (patient: Patient) => void;
  onNewPatient: () => void;
  onStartConsultation: (patient: Patient) => void;
}

export function V1PatientsView({ patients, notes, onSelectPatient, onNewPatient, onStartConsultation }: V1PatientsViewProps) {
  const [query, setQuery] = useState("");
  const visiblePatients = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return patients;
    return patients.filter((patient) => `${patient.firstName} ${patient.lastName}`.toLowerCase().includes(needle));
  }, [patients, query]);

  const noteCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of notes) if (note.patientId) counts.set(note.patientId, (counts.get(note.patientId) ?? 0) + 1);
    return counts;
  }, [notes]);

  return <div className="flex-1 overflow-y-auto p-4 md:p-8"><div className="mx-auto max-w-5xl space-y-6">
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-sm font-medium uppercase tracking-[0.18em] text-primary">Clinical references</p><h1 className="mt-1 text-2xl font-semibold">Patients</h1><p className="mt-1 text-sm text-muted-foreground">Find a patient, review GPTDoc consultation history, or start documenting.</p></div><Button variant="outline" onClick={onNewPatient}><Plus className="mr-2 h-4 w-4" />Add patient reference</Button></div>
    <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Search patients" className="h-11 pl-10" placeholder="Search by patient name" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
    {visiblePatients.length === 0 ? <div className="rounded-xl border border-dashed border-border p-10 text-center"><UserRound className="mx-auto h-8 w-8 text-muted-foreground" /><h2 className="mt-3 font-medium">{patients.length ? "No patients match that search" : "No patients yet"}</h2><p className="mt-1 text-sm text-muted-foreground">{patients.length ? "Try another name." : "Add a minimal patient reference when you are ready to document a consultation."}</p>{!patients.length && <Button className="mt-5" variant="outline" onClick={onNewPatient}>Add patient reference</Button>}</div> : <div className="divide-y rounded-xl border border-border bg-card">{visiblePatients.map((patient) => <div key={patient.id} className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center"><button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => onSelectPatient(patient)}><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><UserRound className="h-4 w-4" /></span><span className="min-w-0"><span className="block truncate font-medium">{patient.firstName} {patient.lastName}</span><span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><FileText className="h-3 w-3" />{noteCounts.get(patient.id) ?? 0} GPTDoc consultation notes</span></span></button><div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row"><Button size="sm" variant="ghost" onClick={() => onSelectPatient(patient)}>History</Button><Button size="sm" variant="medical" onClick={() => onStartConsultation(patient)}><Stethoscope className="mr-2 h-4 w-4" />Start consultation</Button></div></div>)}</div>}
    <p className="text-xs text-muted-foreground">GPTDoc keeps this directory lightweight. Your connected EMR remains the official patient chart.</p>
  </div></div>;
}
