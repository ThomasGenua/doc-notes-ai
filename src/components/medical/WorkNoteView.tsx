import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import type { PatientNote } from "@/types/medical";
import { useAuth } from "@/hooks/useAuth";
import { useActivePatients } from "@/hooks/useActivePatients";
import { useSenderProfile } from "@/hooks/useSenderProfile";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { attestedAbsence, attestedPurpose, buildWorkNote, isCalendarDay, workNoteFileName, workNoteProblems, NOTE_PURPOSES, type NotePurpose, type WorkNoteProblem } from "@/lib/workNote";
import { LETTER_LANGUAGES, LETTER_LANGUAGE_NAMES, type LetterLanguage } from "@/lib/referralLetter";
import { clinicDayRange, clinicToday, formatDocumentDate } from "@/lib/clinicTime";
import { noteFromRow, type PatientNoteRow } from "@/lib/noteRow";
import { clinicDayOfNote } from "@/lib/workNoteVisit";
import { parseCalendarDate, toCalendarDate } from "@/lib/calendarDate";
import { LetterReleaseCard } from "./LetterReleaseCard";
import { DraftBanner, EmrLetterCopy, LetterheadButton, LetterTemplateInsert, SignatureChoice } from "./LetterTools";
import { loadLetterTemplates, templatesForDocument, type LetterTemplate } from "@/lib/letterTemplates";
import { useLetterDraft, type LetterDraftPayload } from "@/hooks/useLetterDraft";
import { unsavedWork } from '@/lib/unsavedWork';
import { apiPost } from "@/lib/api/client";
import { letterSnapshotSaver, type LetterSnapshot } from "@/lib/chartLetters";
import { downloadBase64 } from "@/lib/pdfFile";
import { takeLetterHandoff } from "@/lib/letterHandoff";

/** The note as written, with the patient it was written for. Never read the patient from the form afterwards. */
interface WrittenNote {
  text: string;
  patientId: string;
  patientName: string;
  writtenAt: Date;
  addressee: string;
  edited: boolean;
  /** The seen-on day this text was written with, YYYY-MM-DD. Empty when unknown. */
  seenOn: string;
  /** The signed note whose clinic day was the seen-on date when this text was written. */
  sourceNoteId: string | null;
  /** Absence days this text was written with. Null when the clinician did not excuse a period. */
  absence: { from: string; to: string; returnOn: string } | null;
  /** Work, school, or other activities, as chosen when this text was written. */
  purpose: NotePurpose;
}

interface FormState {
  patientId: string;
  addressee: string;
  purpose: NotePurpose;
  language: LetterLanguage;
  seenOn: string;
  includeDob: boolean;
  excuse: boolean;
  excusedFrom: string;
  excusedTo: string;
  returnOn: string;
  restrictions: string;
  details: string;
}

const today = () => toCalendarDate(clinicToday());

function emptyForm(language: LetterLanguage = "en"): FormState {
  return {
    patientId: "",
    addressee: "",
    purpose: "work",
    language,
    seenOn: today(),
    includeDob: false,
    excuse: true,
    excusedFrom: today(),
    excusedTo: "",
    returnOn: "",
    restrictions: "",
    details: "",
  };
}

/** Whether the record shows a visit for the patient on that clinic day. `unknown` when it could not be read. */
type VisitCheck = "checking" | "found" | "none" | "unknown";

export function WorkNoteView({ onOpenNote }: { onOpenNote?: (noteId: string) => void } = {}) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const { patients, error: patientsError, reload: loadPatients } = useActivePatients();
  const { profile, error: profileError, reload: loadProfile } = useSenderProfile();

  const [form, setForm] = useState<FormState>(() => emptyForm());
  const [note, setNote] = useState<WrittenNote | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [visit, setVisit] = useState<VisitCheck>("unknown");
  const [signedNotes, setSignedNotes] = useState<PatientNote[]>([]);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [notesReady, setNotesReady] = useState(false);
  const [linkedNoteId, setLinkedNoteId] = useState<string | null>(null);
  const [pendingSourceId, setPendingSourceId] = useState<string | null>(null);
  const [pendingSourceMode, setPendingSourceMode] = useState<'match' | 'apply'>('match');
  const [applySignature, setApplySignature] = useState(false);
  const [derivedFrom, setDerivedFrom] = useState<string | null>(null);
  const [templates, setTemplates] = useState<LetterTemplate[]>([]);
  const [templateRef, setTemplateRef] = useState<{ id: string; version: number; name: string } | null>(null);

  const patient = useMemo(() => patients?.find((p) => p.id === form.patientId) ?? null, [patients, form.patientId]);
  const snapshots = useRef(letterSnapshotSaver());
  const pendingDraft = useMemo(() => ({ id: null as string | null, letterId: null as string | null }), []);
  const restoreDraft = useCallback((payload: LetterDraftPayload) => {
    const stored = payload.fields.form;
    const storedForm = stored && typeof stored === 'object' ? stored as Partial<FormState> : null;
    if (storedForm) setForm(stored as FormState);
    setTemplateRef(payload.templateId ? { id: payload.templateId, version: payload.templateVersion ?? 1, name: payload.templateName } : null);
    setApplySignature(payload.applySignature);
    setDerivedFrom(payload.derivedFromLetterId);
    if (payload.text.trim()) setNote({ text: payload.text, patientId: form.patientId, patientName: typeof payload.fields.patientName === 'string' ? payload.fields.patientName : '', writtenAt: typeof payload.fields.writtenAt === 'string' ? new Date(payload.fields.writtenAt) : new Date(), addressee: payload.recipient, edited: true, seenOn: typeof storedForm?.seenOn === 'string' ? storedForm.seenOn : '', sourceNoteId: payload.sourceNoteId, absence: attestedAbsence(storedForm ?? {}), purpose: attestedPurpose(storedForm?.purpose) ?? 'work' });
    else setNote(null);
    setLinkedNoteId(payload.sourceNoteId);
  }, [form.patientId]);
  const draftPayload = useMemo<LetterDraftPayload | null>(() => form.patientId ? {
    title: note ? `Note for ${note.patientName}` : '', text: note?.text ?? '', fileName: note ? workNoteFileName(note.patientName, note.writtenAt) : '',
    documentLanguage: form.language, recipient: form.addressee, contactId: null, contactSnapshot: {}, templateId: templateRef?.id ?? null, templateVersion: templateRef?.version ?? null, templateName: templateRef?.name ?? '',
    sourceNoteId: note?.sourceNoteId && note.sourceNoteId === linkedNoteId ? note.sourceNoteId : null,
    fields: { form, patientName: note?.patientName ?? '', writtenAt: note?.writtenAt.toISOString() ?? null, includeDob: form.includeDob, dateOfBirth: form.includeDob && patient?.dateOfBirth ? toCalendarDate(patient.dateOfBirth) : '' },
    attachmentIds: [], derivedFromLetterId: derivedFrom, applySignature,
  } : null, [form, note, patient, derivedFrom, applySignature, templateRef, linkedNoteId]);
  const draft = useLetterDraft({ patientId: form.patientId, kind: 'work_note', payload: draftPayload, onRestore: restoreDraft });
  const chartCopy = useMemo<LetterSnapshot | null>(() => note ? {
    patientId: note.patientId,
    kind: 'work_note',
    title: ui('Note for {patient}', { patient: note.patientName }),
    text: note.text,
    fileName: workNoteFileName(note.patientName, note.writtenAt),
    recipient: note.addressee,
    documentLanguage: form.language,
    applySignature,
    sourceNoteId: note.sourceNoteId && note.sourceNoteId === linkedNoteId ? note.sourceNoteId : null,
    derivedFromId: derivedFrom,
    templateId: templateRef?.id ?? null,
    templateVersion: templateRef?.version ?? null,
    templateName: templateRef?.name ?? '',
    fields: {
      includeDob: form.includeDob,
      dateOfBirth: form.includeDob && patient?.dateOfBirth ? toCalendarDate(patient.dateOfBirth) : '',
      ...(isCalendarDay(note.seenOn) ? { seenOn: note.seenOn } : {}),
      ...(note.absence ? {
        excusedFrom: note.absence.from,
        excusedTo: note.absence.to,
        ...(note.absence.returnOn ? { returnOn: note.absence.returnOn } : {}),
      } : {}),
      purpose: note.purpose,
    },
  } : null, [note, form.language, form.includeDob, applySignature, derivedFrom, templateRef, patient, ui, linkedNoteId]);
  const saveChartCopy = async () => {
    if (!chartCopy) throw new Error('No letter to save');
    const saved = await snapshots.current(chartCopy);
    // Save the working draft too before reporting the copy saved, so leaving
    // straight away is not stopped by a draft still waiting out its pause.
    await draft.flush();
    return saved;
  };
  useEffect(() => { void loadLetterTemplates().then(setTemplates); }, []);
  useEffect(() => {
    const handoff = takeLetterHandoff('work_note');
    if (!handoff) return;
    pendingDraft.id = handoff.draftId ?? null;
    pendingDraft.letterId = handoff.letterId ?? null;
    if (handoff.sourceNoteId && !handoff.draftId && !handoff.letterId) {
      setPendingSourceMode('apply');
      setPendingSourceId(handoff.sourceNoteId);
    }
    setForm(current => ({ ...current, patientId: handoff.patientId }));
  }, [pendingDraft]);
  useEffect(() => {
    if ((!pendingDraft.id && !pendingDraft.letterId) || !form.patientId) return;
    const id = pendingDraft.id;
    const letterId = pendingDraft.letterId;
    pendingDraft.id = null;
    pendingDraft.letterId = null;
    if (id) void draft.resume(id);
    if (letterId) {
      setDerivedFrom(letterId);
      void apiPost<{ text: string; patient_id: string; patient_name: string; recipient: string; source_note_id?: string | null; fields?: { seenOn?: string; purpose?: string; excusedFrom?: string; excusedTo?: string; returnOn?: string } }>('/clinical/letters/get', { patientId: form.patientId, id: letterId }).then(result => {
        if (!result.data || result.data.patient_id !== form.patientId) return;
        const fields = result.data.fields ?? {};
        const seenOn = typeof fields.seenOn === 'string' && isCalendarDay(fields.seenOn) ? fields.seenOn : '';
        const purpose = attestedPurpose(fields.purpose) ?? 'work';
        const absence = attestedAbsence({
          excuse: true,
          excusedFrom: typeof fields.excusedFrom === 'string' ? fields.excusedFrom : '',
          excusedTo: typeof fields.excusedTo === 'string' ? fields.excusedTo : '',
          returnOn: typeof fields.returnOn === 'string' ? fields.returnOn : '',
        });
        setForm(prev => ({
          ...prev,
          addressee: result.data!.recipient?.trim() ?? '',
          purpose,
          ...(seenOn ? { seenOn } : {}),
          excuse: Boolean(absence),
          excusedFrom: absence?.from ?? '',
          excusedTo: absence?.to ?? '',
          returnOn: absence?.returnOn ?? '',
        }));
        setPendingSourceMode('match');
        setPendingSourceId(typeof result.data.source_note_id === 'string' ? result.data.source_note_id : null);
        setNote({ text: result.data.text, patientId: result.data.patient_id, patientName: result.data.patient_name, writtenAt: new Date(), addressee: result.data.recipient?.trim() ?? '', edited: true, seenOn, sourceNoteId: null, absence, purpose });
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.patientId, pendingDraft]);
  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((prev) => ({ ...prev, [key]: value }));

  const useSignedNoteDay = (noteId: string) => {
    const found = signedNotes.find((item) => item.id === noteId);
    const seenOn = clinicDayOfNote(found?.createdAt);
    if (!seenOn) return;
    setLinkedNoteId(noteId);
    setForm((prev) => ({ ...prev, seenOn }));
  };

  const linkedNote = signedNotes.find((item) => item.id === linkedNoteId) ?? null;

  // Is there a visit or a note for this patient on that day? A note that says
  // "was seen" is a statement of fact; the record is the way to notice a slip
  // of the wrong date or the wrong patient before it is handed to an employer.
  // Advisory only: a phone call is a visit too, and the clinician is the authority.
  useEffect(() => {
    if (!form.patientId || !userId || !isCalendarDay(form.seenOn)) {
      setVisit("unknown");
      return;
    }
    let cancelled = false;
    setVisit("checking");
    void (async () => {
      const day = parseCalendarDate(form.seenOn);
      if (!day) return setVisit("unknown");
      const { start, end } = clinicDayRange(day);
      const [appointments, notes] = await Promise.all([
        supabase
          .from("appointments")
          .select("status")
          .eq("patient_id", form.patientId)
          .gte("scheduled_at", start.toISOString())
          .lt("scheduled_at", end.toISOString()),
        supabase
          .from("patient_notes")
          .select("id")
          .eq("patient_id", form.patientId)
          .gte("created_at", start.toISOString())
          .lt("created_at", end.toISOString())
          .limit(1),
      ]);
      if (cancelled) return;
      if (appointments.error || notes.error) return setVisit("unknown");
      // A visit that was cancelled or missed is not a visit.
      const held = ((appointments.data ?? []) as Array<{ status: string }>).some(
        (row) => row.status !== "cancelled" && row.status !== "no_show",
      );
      setVisit(held || (notes.data ?? []).length > 0 ? "found" : "none");
    })();
    return () => {
      cancelled = true;
    };
  }, [form.patientId, form.seenOn, userId]);

  // A hand-edited date, or a restored link whose day no longer matches, is not that note's date.
  useEffect(() => {
    if (!linkedNoteId || !linkedNote) return;
    if (clinicDayOfNote(linkedNote.createdAt) !== form.seenOn) setLinkedNoteId(null);
  }, [linkedNoteId, linkedNote, form.seenOn]);

  // A saved copy may name a source note. Keep that link only when the note is still
  // on this chart and its clinic day is still the seen-on day. The note's wording stays out.
  useEffect(() => {
    if (!pendingSourceId || !notesReady || !form.patientId) return;
    const id = pendingSourceId;
    const seenOn = form.seenOn;
    let cancelled = false;
    void (async () => {
      let found = signedNotes.find((item) => item.id === id) ?? null;
      if (!found) {
        const { data, error } = await supabase.from('patient_notes').select('*').eq('id', id).eq('patient_id', form.patientId).maybeSingle();
        if (cancelled || error || !data) found = null;
        else {
          const row = data as PatientNoteRow;
          found = row.signed_at || row.status === 'approved' ? noteFromRow(row) : null;
        }
      }
      if (cancelled) return;
      setPendingSourceId(null);
      const day = found ? clinicDayOfNote(found.createdAt) : '';
      if (!found || !day) return;
      if (pendingSourceMode === 'apply') {
        setForm((prev) => ({ ...prev, seenOn: day }));
        setLinkedNoteId(id);
        return;
      }
      if (day !== seenOn) return;
      setLinkedNoteId(id);
      setNote((current) => current ? { ...current, sourceNoteId: id } : current);
    })();
    return () => { cancelled = true; };
  }, [pendingSourceId, pendingSourceMode, notesReady, signedNotes, form.seenOn, form.patientId]);

  // Signed notes offer a visit day. They do not offer wording for an employer.
  useEffect(() => {
    setSignedNotes([]);
    setNotesError(null);
    setNotesReady(false);
    if (!form.patientId || !userId) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase
        .from("patient_notes")
        .select("*")
        .eq("patient_id", form.patientId)
        .or("signed_at.not.is.null,status.eq.approved")
        .order("created_at", { ascending: false })
        .limit(20);
      if (cancelled) return;
      if (error) {
        setNotesError(error.message);
        return;
      }
      setSignedNotes(((data ?? []) as PatientNoteRow[]).map(noteFromRow));
      setNotesReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [form.patientId, userId]);

  const choosePatient = async (patientId: string) => {
    if (patientId === form.patientId) return;
    if (note && !window.confirm(ui("Choosing another patient clears the note for {name}. Continue?", { name: note.patientName }))) return;
    if (unsavedWork.hasDirty() && !await unsavedWork.request(() => {})) return;
    setNote(null);
    setProblems([]);
    setLinkedNoteId(null);
    setPendingSourceId(null);
    setPendingSourceMode('match');
    // Everything about the last patient goes with them; only the language stays.
    setForm({ ...emptyForm(form.language), patientId });
  };

  const message: Record<WorkNoteProblem, string> = {
    patient: ui("Choose the patient."),
    seenOn: ui("Say the day the patient was seen."),
    seenInFuture: ui("The patient cannot have been seen on a day that has not come yet."),
    absenceIncomplete: ui("Give both the first and the last day of the absence, or turn the absence off."),
    absenceOrder: ui("The first day of the absence is after the last."),
    returnWithoutAbsence: ui("A return date needs an absence."),
    returnBeforeEnd: ui("The return date must be after the last day of the absence."),
    sender: ui("Add your name in Settings first, so the letter can be signed."),
  };

  const write = () => {
    if (note?.edited && !window.confirm(ui("Writing the note again replaces your changes to it. Continue?"))) return;
    const excused = form.excuse ? { excusedFrom: form.excusedFrom, excusedTo: form.excusedTo, returnOn: form.returnOn } : {};
    const found = workNoteProblems({
      sender: { name: profile?.fullName ?? "" },
      patient: { name: patient ? `${patient.firstName} ${patient.lastName}` : "" },
      seenOn: form.seenOn,
      today: today(),
      ...excused,
    });
    setProblems(found.map((problem) => message[problem]));
    if (found.length > 0 || !patient || !profile) return;

    const now = new Date();
    const name = `${patient.firstName} ${patient.lastName}`;
    setNote({
      text: buildWorkNote({
        language: form.language,
        now,
        sender: { name: profile.fullName, specialty: profile.specialty, licence: profile.licenceNumber },
        patient: { name, dateOfBirth: form.includeDob && patient.dateOfBirth ? toCalendarDate(patient.dateOfBirth) : undefined },
        addressee: form.addressee,
        purpose: form.purpose,
        seenOn: form.seenOn,
        ...excused,
        restrictions: form.excuse ? form.restrictions : "",
        details: form.details,
      }),
      patientId: patient.id,
      patientName: name,
      writtenAt: now,
      addressee: form.addressee.trim(),
      edited: false,
      seenOn: form.seenOn,
      sourceNoteId: linkedNoteId,
      absence: attestedAbsence(form),
      purpose: form.purpose,
    });
  };

  const loading = patients === null && !patientsError;
  const noPatients = patients !== null && patients.length === 0;
  const patientName = patient ? `${patient.firstName} ${patient.lastName}` : "";
  const beforeVisit = form.excuse && isCalendarDay(form.excusedFrom) && isCalendarDay(form.seenOn) && form.excusedFrom < form.seenOn;

  return (
    <div className="flex-1 flex flex-col p-4 md:p-6 overflow-y-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground">{ui("Work & School Notes")}</h1>
        <p className="text-muted-foreground">{ui("Write a note for a patient to give to an employer or a school.")}</p>
      </div>

      {patientsError && (
        <div className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm" role="alert">
          <p>{ui("Patients could not be loaded: {reason}", { reason: patientsError })}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => void loadPatients()}>{ui("Retry")}</Button>
        </div>
      )}
      {profileError && (
        <div className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm" role="alert">
          <p>{ui("Your profile could not be loaded, so the letter cannot be signed: {reason}", { reason: profileError })}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => void loadProfile()}>{ui("Retry")}</Button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">{ui("Patient")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="worknote-patient">{ui("Select Patient")}</Label>
                <Select value={form.patientId} onValueChange={choosePatient} disabled={loading || noPatients}>
                  <SelectTrigger id="worknote-patient">
                    <SelectValue placeholder={loading ? ui("Loading patients…") : ui("Choose patient...")} />
                  </SelectTrigger>
                  <SelectContent>
                    {(patients ?? []).map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.lastName}, {p.firstName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {noPatients && <p className="text-sm text-muted-foreground">{ui("There are no active patients yet. Add a patient first.")}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="worknote-seen">{ui("Seen on")} *</Label>
                <Input id="worknote-seen" type="date" value={form.seenOn} onChange={(e) => { update("seenOn", e.target.value); setLinkedNoteId(null); }} />
                {patient && visit === "none" && (
                  <p className="text-sm text-warning" role="status">
                    {ui("There is no visit or note for {patient} on {date} in the record. Confirm only a visit that took place.", { patient: patientName, date: form.seenOn })}
                  </p>
                )}
                {patient && visit === "unknown" && isCalendarDay(form.seenOn) && (
                  <p className="text-xs text-muted-foreground">{ui("The record could not be checked for a visit on that day.")}</p>
                )}
              </div>
              {patient && (
                <div className="space-y-2">
                  <Label htmlFor="worknote-source">{ui("Set the seen-on date from a signed note (optional)")}</Label>
                  <Select key={form.patientId} onValueChange={useSignedNoteDay} disabled={signedNotes.length === 0}>
                    <SelectTrigger id="worknote-source">
                      <SelectValue placeholder={signedNotes.length === 0 ? ui("No signed notes for this patient") : ui("Choose a signed note...")} />
                    </SelectTrigger>
                    <SelectContent>
                      {signedNotes.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {formatDocumentDate(item.createdAt)} — {item.chiefComplaint || ui("No chief complaint")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{ui("Only the date is used. Findings, assessment, and plan are not copied onto a note for an employer or a school.")}</p>
                  {linkedNoteId && (
                    <p className="text-sm text-muted-foreground">
                      {linkedNote
                        ? ui("The seen-on date comes from the signed note of {date}. None of that note is copied into this letter.", { date: formatDocumentDate(linkedNote.createdAt) })
                        : ui("The seen-on date comes from a signed note. None of that note is copied into this letter.")}
                    </p>
                  )}
                  {linkedNoteId && onOpenNote && (
                    <Button type="button" variant="outline" size="sm" onClick={() => {
                      const noteId = linkedNoteId;
                      void unsavedWork.request(() => onOpenNote(noteId));
                    }}>{ui("Open the signed note")}</Button>
                  )}
                  {notesError && <p className="text-sm text-destructive" role="alert">{ui("Signed notes could not be loaded: {reason}", { reason: notesError })}</p>}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">{ui("The note")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="worknote-addressee">{ui("Addressed to (optional)")}</Label>
                  <Input id="worknote-addressee" placeholder={ui("Employer or school")} value={form.addressee} onChange={(e) => update("addressee", e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="worknote-purpose">{ui("Note for")}</Label>
                  <Select value={form.purpose} onValueChange={(value) => update("purpose", value as NotePurpose)}>
                    <SelectTrigger id="worknote-purpose">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {NOTE_PURPOSES.map((value) => (
                        <SelectItem key={value} value={value}>
                          {value === "work" ? ui("Work") : value === "school" ? ui("School") : ui("Other activities")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Checkbox id="worknote-excuse" checked={form.excuse} onCheckedChange={(value) => update("excuse", value === true)} />
                <Label htmlFor="worknote-excuse" className="font-normal cursor-pointer">{ui("Excuse the patient for a period")}</Label>
              </div>

              {form.excuse && (
                <>
                  <div className="grid items-end gap-4 sm:grid-cols-3">
                    <div className="space-y-2">
                      <Label htmlFor="worknote-from">{ui("First day of absence")}</Label>
                      <Input id="worknote-from" type="date" value={form.excusedFrom} onChange={(e) => update("excusedFrom", e.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="worknote-to">{ui("Last day of absence")}</Label>
                      <Input id="worknote-to" type="date" value={form.excusedTo} onChange={(e) => update("excusedTo", e.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="worknote-return">{ui("Return date (optional)")}</Label>
                      <Input id="worknote-return" type="date" value={form.returnOn} onChange={(e) => update("returnOn", e.target.value)} />
                    </div>
                  </div>
                  {beforeVisit && (
                    <p className="text-sm text-warning" role="status">{ui("This excuses days before the visit. State only what you can attest to.")}</p>
                  )}
                  <div className="space-y-2">
                    <Label htmlFor="worknote-restrictions">{ui("Restrictions or accommodations (optional)")}</Label>
                    <Textarea id="worknote-restrictions" value={form.restrictions} onChange={(e) => update("restrictions", e.target.value)} rows={2} />
                  </div>
                </>
              )}

              <div className="space-y-2">
                <Label htmlFor="worknote-details">{ui("Anything else to include (optional)")}</Label>
                <Textarea id="worknote-details" value={form.details} onChange={(e) => update("details", e.target.value)} rows={2} />
                <p className="text-xs text-muted-foreground">
                  {ui("The reason for the visit is not stated unless you write it here. It is the patient's to share.")}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Checkbox id="worknote-dob" checked={form.includeDob} onCheckedChange={(value) => update("includeDob", value === true)} disabled={!patient?.dateOfBirth} />
                <Label htmlFor="worknote-dob" className="font-normal cursor-pointer">{ui("Include the date of birth")}</Label>
              </div>

              <div className="space-y-2">
                <Label htmlFor="worknote-language">{ui("Letter language")}</Label>
                <Select value={form.language} onValueChange={(value) => update("language", value as LetterLanguage)}>
                  <SelectTrigger id="worknote-language">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LETTER_LANGUAGES.map((value) => (
                      <SelectItem key={value} value={value}>{LETTER_LANGUAGE_NAMES[value]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {problems.length > 0 && (
                <ul className="list-disc pl-5 text-sm text-destructive" role="alert">
                  {problems.map((text) => <li key={text}>{text}</li>)}
                </ul>
              )}

              <LetterheadButton />
              <SignatureChoice applied={applySignature} onChange={setApplySignature} />
              <DraftBanner status={draft.status} conflict={draft.conflict} notice={draft.notice} available={draft.available} onResume={id => void draft.resume(id)} onRetry={() => void draft.retry()} onDiscard={() => void draft.discard()} onReload={() => void draft.reload()} />
              <Button variant="medical" onClick={write} className="w-full" disabled={profile === null && !profileError}>
                <Sparkles className="w-4 h-4 mr-2" />
                {note ? ui("Write the note again") : ui("Write the note")}
              </Button>
            </CardContent>
          </Card>
        </div>

        <LetterTemplateInsert templates={templatesForDocument(templates, 'work_note')} patient={patient} canInsert={Boolean(note)} onInsert={(text, template) => {
          setTemplateRef(template);
          setNote(current => current ? { ...current, text, edited: true } : current);
        }} />
        <LetterReleaseCard
          document={note}
          onTextChange={(text) => setNote((prev) => (prev ? { ...prev, text, edited: true } : prev))}
          auditKind="work_note"
          subjectLine={chartCopy?.title ?? ''}
          fileName={chartCopy?.fileName ?? ''}
          printTitle={ui("Medical note")}
          faxSubject={note ? `Medical note: ${note.patientName}` : ""}
          faxRecipient={chartCopy?.recipient ?? ''}
          faxKind="letter"
          writtenKey={note?.writtenAt.getTime()}
          emptyTitle={ui("No note written yet")}
          emptyHint={ui("Choose a patient, fill in the details and select Write the note.")}
          persistChartCopy={chartCopy ? saveChartCopy : undefined}
          chartCopyKey={chartCopy ? JSON.stringify(chartCopy) : undefined}
        />
        {note && <>
          <Button type="button" variant="outline" size="sm" onClick={() => void (async () => {
            const saved = await saveChartCopy();
            const result = await apiPost<{ pdfBase64: string; fileName: string }>('/clinical/letters/pdf', { patientId: note.patientId, id: saved.id });
            if (result.data) downloadBase64(result.data.fileName, result.data.pdfBase64);
          })()}>{ui('Download PDF')}</Button>
          <EmrLetterCopy patientName={note.patientName} title={`Note for ${note.patientName}`} text={note.text} date={note.writtenAt.toISOString().slice(0, 10)} />
        </>}
      </div>
    </div>
  );
}
