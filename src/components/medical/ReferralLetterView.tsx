import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WorkbenchDraftImport } from './WorkbenchDraftImport';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sparkles } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useActivePatients } from "@/hooks/useActivePatients";
import { useSenderProfile } from "@/hooks/useSenderProfile";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import type { PatientNote } from "@/types/medical";
import { toCalendarDate } from "@/lib/calendarDate";
import { formatDocumentDate } from "@/lib/clinicTime";
import { noteFromRow, type PatientNoteRow } from "@/lib/noteRow";
import { referralFromNote, referralHistoryFromNote } from "@/lib/referralFromNote";
import {
  REFERRAL_SPECIALTIES,
  REFERRAL_URGENCIES,
  LETTER_LANGUAGES,
  LETTER_LANGUAGE_NAMES,
  buildReferralLetter,
  referralFileName,
  referralLetterProblems,
  specialtyLabel,
  splitList,
  type LetterLanguage,
  type ReferralUrgency,
} from "@/lib/referralLetter";
import { LetterReleaseCard } from "./LetterReleaseCard";
import { AttachmentChooser, DraftBanner, EmrLetterCopy, LetterheadButton, LetterTemplateInsert, RecipientDirectory, SignatureChoice, type ChartDocument, type RecipientContact } from "./LetterTools";
import { downloadBase64 } from "@/lib/pdfFile";
import { useLetterDraft, type LetterDraftPayload } from "@/hooks/useLetterDraft";
import { unsavedWork } from '@/lib/unsavedWork';
import { apiPost } from "@/lib/api/client";
import { letterSnapshotSaver, type LetterSnapshot } from "@/lib/chartLetters";
import { takeLetterHandoff } from "@/lib/letterHandoff";
import { loadLetterTemplates, templatesForDocument, type LetterTemplate } from "@/lib/letterTemplates";

const OTHER = "__other__";

/** The letter as written, with the patient it was written for. Never read the patient from the form afterwards. */
interface WrittenLetter {
  text: string;
  patientId: string;
  patientName: string;
  specialty: string;
  doctor: string;
  writtenAt: Date;
  language: LetterLanguage;
  edited: boolean;
}

interface FormState {
  patientId: string;
  specialty: string;
  specialtyOther: string;
  doctor: string;
  urgency: ReferralUrgency;
  language: LetterLanguage;
  reason: string;
  history: string;
  allergies: string;
  medications: string;
  investigations: string;
}

const EMPTY_FORM: FormState = {
  patientId: "",
  specialty: "",
  specialtyOther: "",
  doctor: "",
  urgency: "routine",
  language: "en",
  reason: "",
  history: "",
  allergies: "",
  medications: "",
  investigations: "",
};

/** The fields that belong to one patient. Changing patient clears these and only these. */
const PATIENT_FIELDS: Partial<FormState> = {
  reason: "",
  history: "",
  allergies: "",
  medications: "",
  investigations: "",
};

export function ReferralLetterView({workbenchSeed,onOpenNote}:{workbenchSeed?:import('@/lib/clinicalWorkbench').WorkbenchEditorSeed;onOpenNote?:(noteId:string)=>void}={}) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  // The id, not the object: effects keyed on the object re-run whenever the auth
  // provider hands back a new one.
  const userId = user?.id ?? null;

  const { patients, error: patientsError, reload: loadPatients } = useActivePatients();
  const { profile, error: profileError, reload: loadProfile } = useSenderProfile();
  const [signedNotes, setSignedNotes] = useState<PatientNote[]>([]);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [notesReady, setNotesReady] = useState(false);
  const [sourceNoteId, setSourceNoteId] = useState<string | null>(null);
  const pendingSavedSource = useRef<string | null>(null);
  const missingSourceCleared = useRef(false);
  const fillChartOnOpen = useRef(false);
  const [includeAssessment, setIncludeAssessment] = useState(false);

  const [form, setForm] = useState<FormState>(()=>({...EMPTY_FORM,patientId:workbenchSeed?.patientId??''}));
  const [letter, setLetter] = useState<WrittenLetter | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [contact, setContact] = useState<RecipientContact | null>(null);
  const [attachmentIds, setAttachmentIds] = useState<string[]>([]);
  const [documents, setDocuments] = useState<ChartDocument[]>([]);
  const [referralId, setReferralId] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfDraft, setPdfDraft] = useState(false);
  const [templates, setTemplates] = useState<LetterTemplate[]>([]);
  const [derivedFrom, setDerivedFrom] = useState<string | null>(null);
  const [applySignature, setApplySignature] = useState(false);
  const [templateRef, setTemplateRef] = useState<{ id: string; version: number; name: string } | null>(null);
  const snapshots = useRef(letterSnapshotSaver());
  const referralKeys = useRef(new Map<string, string>());

  const patient = useMemo(() => patients?.find((p) => p.id === form.patientId) ?? null, [patients, form.patientId]);
  const linkedNote = useMemo(() => signedNotes.find(note => note.id === sourceNoteId) ?? null, [signedNotes, sourceNoteId]);

  // The patient's signed notes, so a letter can start from a visit rather than a blank box.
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
        setNotesReady(true);
        return;
      }
      setSignedNotes(((data ?? []) as PatientNoteRow[]).map(noteFromRow));
      setNotesReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [form.patientId, userId]);

  useEffect(() => {
    setDocuments([]);
    setAttachmentIds([]);
    if (!form.patientId) return;
    let cancelled = false;
    void supabase.from('patient_documents').select('id, file_name, file_type, file_size, uploaded_at, file_path').eq('patient_id', form.patientId).order('uploaded_at', { ascending: false }).then(({ data }) => {
      if (!cancelled) setDocuments((data ?? []) as ChartDocument[]);
    });
    return () => { cancelled = true; };
  }, [form.patientId]);
  useEffect(() => { void loadLetterTemplates().then(setTemplates); }, []);

  const restoreDraft = useCallback((payload: LetterDraftPayload) => {
    const stored = payload.fields.form;
    if (stored && typeof stored === 'object') setForm(stored as FormState);
    setAttachmentIds(payload.attachmentIds);
    setContact(payload.contactSnapshot.name ? { id: payload.contactId ?? '', name: payload.contactSnapshot.name, status: 'active', favorite: false, version: 1, updated_at: '', last_verified_on: null, notes: payload.contactSnapshot.notes ?? '', requirements: payload.contactSnapshot.requirements ?? '', organization: payload.contactSnapshot.organization ?? '', specialty: payload.contactSnapshot.specialty ?? '', address: payload.contactSnapshot.address ?? '', phone: payload.contactSnapshot.phone ?? '', fax: payload.contactSnapshot.fax ?? '' } : null);
    setTemplateRef(payload.templateId ? { id: payload.templateId, version: payload.templateVersion ?? 1, name: payload.templateName } : null);
    setApplySignature(payload.applySignature);
    setDerivedFrom(payload.derivedFromLetterId);
    setSourceNoteId(payload.sourceNoteId);
    if (payload.text.trim()) {
      setLetter({ text: payload.text, patientId: form.patientId, patientName: typeof payload.fields.patientName === 'string' ? payload.fields.patientName : '', specialty: typeof payload.fields.specialty === 'string' ? payload.fields.specialty : '', doctor: typeof payload.fields.doctor === 'string' ? payload.fields.doctor : '', writtenAt: typeof payload.fields.writtenAt === 'string' ? new Date(payload.fields.writtenAt) : new Date(), language: payload.documentLanguage, edited: true });
    } else setLetter(null);
  }, [form.patientId]);

  const draftPayload = useMemo<LetterDraftPayload | null>(() => form.patientId ? {
    title: letter ? `${letter.patientName} ${letter.specialty}` : '',
    text: letter?.text ?? '',
    fileName: letter ? referralFileName(letter.patientName, letter.writtenAt) : '',
    documentLanguage: form.language,
    recipient: contact?.name || letter?.doctor || '',
    contactId: contact?.id || null,
    contactSnapshot: contact ? { name: contact.name, organization: contact.organization, specialty: contact.specialty, address: contact.address, phone: contact.phone, fax: contact.fax, notes: contact.notes, requirements: contact.requirements } : {},
    templateId: templateRef?.id ?? null, templateVersion: templateRef?.version ?? null, templateName: templateRef?.name ?? '',
    sourceNoteId,
    fields: { form, patientName: letter?.patientName ?? '', writtenAt: letter?.writtenAt.toISOString() ?? null, specialty: letter?.specialty ?? '', doctor: letter?.doctor ?? '', includeDob: true, dateOfBirth: patient?.dateOfBirth ? toCalendarDate(patient.dateOfBirth) : '' },
    attachmentIds,
    derivedFromLetterId: derivedFrom,
    applySignature,
  } : null, [form, letter, contact, attachmentIds, patient, derivedFrom, applySignature, templateRef, sourceNoteId]);
  const draft = useLetterDraft({ patientId: form.patientId, kind: 'referral_letter', payload: draftPayload, onRestore: restoreDraft });
  const chartCopy = useMemo<LetterSnapshot | null>(() => {
    if (!letter) return null;
    const recipient = contact?.name || letter.doctor || specialtyLabel(letter.specialty, ui);
    return {
      patientId: letter.patientId,
      kind: 'referral_letter',
      title: ui('Letter for {patient} to {specialty}', { patient: letter.patientName, specialty: specialtyLabel(letter.specialty, ui) }),
      text: letter.text,
      fileName: referralFileName(letter.patientName, letter.writtenAt),
      recipient,
      documentLanguage: letter.language,
      contactId: contact?.id || null,
      attachmentIds,
      applySignature,
      templateId: templateRef?.id ?? null,
      templateVersion: templateRef?.version ?? null,
      templateName: templateRef?.name ?? '',
      derivedFromId: derivedFrom,
      sourceNoteId,
      fields: {
        specialty: letter.specialty,
        reason: form.reason,
        urgency: form.urgency,
        includeDob: Boolean(patient?.dateOfBirth),
        dateOfBirth: patient?.dateOfBirth ? toCalendarDate(patient.dateOfBirth) : '',
      },
    };
  }, [letter, contact, attachmentIds, applySignature, templateRef, derivedFrom, form.reason, form.urgency, patient, sourceNoteId, ui]);
  const saveChartCopy = async () => {
    if (!chartCopy) throw new Error('No letter to save');
    const saved = await snapshots.current(chartCopy);
    // Save the working draft too before reporting the copy saved, so leaving
    // straight away is not stopped by a draft still waiting out its pause.
    await draft.flush();
    return saved;
  };

  const pendingDraft = useMemo(() => ({ id: null as string | null, letterId: null as string | null, sourceNoteId: null as string | null }), []);
  useEffect(() => {
    const handoff = takeLetterHandoff('referral_letter');
    if (!handoff) return;
    pendingDraft.id = handoff.draftId ?? null;
    pendingDraft.letterId = handoff.letterId ?? null;
    pendingDraft.sourceNoteId = handoff.sourceNoteId ?? null;
    fillChartOnOpen.current = !handoff.draftId && !handoff.letterId && !handoff.sourceNoteId;
    setForm(current => ({ ...current, patientId: handoff.patientId }));
  }, [pendingDraft]);
  useEffect(() => {
    if (!fillChartOnOpen.current || !patient) return;
    fillChartOnOpen.current = false;
    if (patient.id !== form.patientId) return;
    setForm((prev) => ({
      ...prev,
      history: patient.medicalHistory.join('; '),
      allergies: patient.allergies.join(', '),
      medications: patient.currentMedications.join(', '),
    }));
  }, [patient, form.patientId]);
  useEffect(() => {
    if ((!pendingDraft.id && !pendingDraft.letterId) || !form.patientId) return;
    const id = pendingDraft.id;
    const letterId = pendingDraft.letterId;
    pendingDraft.id = null;
    pendingDraft.letterId = null;
    if (id) void draft.resume(id);
    if (letterId) {
      setDerivedFrom(letterId);
      void apiPost<{ text: string; patient_id: string; patient_name: string; recipient: string; document_language: 'en' | 'fr'; source_note_id?: string | null }>('/clinical/letters/get', { patientId: form.patientId, id: letterId }).then(result => {
        if (!result.data || result.data.patient_id !== form.patientId) return;
        setLetter({ text: result.data.text, patientId: result.data.patient_id, patientName: result.data.patient_name, specialty: '', doctor: result.data.recipient, writtenAt: new Date(), language: result.data.document_language ?? 'en', edited: true });
        pendingSavedSource.current = typeof result.data.source_note_id === 'string' ? result.data.source_note_id : null;
      });
    }
    // resume is recreated each render; this should run once when the handed-off chart is selected.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.patientId, pendingDraft]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const choosePatient = async (patientId: string) => {
    if (patientId === form.patientId) return;
    if (letter && !window.confirm(ui("Choosing another patient clears the letter for {name}. Continue?", { name: letter.patientName }))) {
      return;
    }
    if (unsavedWork.hasDirty() && !await unsavedWork.request(() => {})) return;
    const chosen = patients?.find((p) => p.id === patientId);
    if (!chosen) return;
    setLetter(null);
    setProblems([]);
    setSourceNoteId(null);
    setIncludeAssessment(false);
    setForm((prev) => ({
      ...prev,
      ...PATIENT_FIELDS,
      patientId,
      // From the chart, to be checked: an allergy list that is out of date is worse than an empty box.
      history: chosen.medicalHistory.join("; "),
      allergies: chosen.allergies.join(", "),
      medications: chosen.currentMedications.join(", "),
    }));
  };

  const applySignedNote = (noteId: string, include: boolean) => {
    const note = signedNotes.find((n) => n.id === noteId);
    if (!note || !patient) return;
    const pulled = referralFromNote(note, { includeAssessment: include });
    setForm((prev) => ({
      ...prev,
      reason: pulled.reason || prev.reason,
      history: referralHistoryFromNote({
        reported: pulled.reported,
        assessment: pulled.assessment,
        assessmentHeading: ui("Assessment from that note"),
        chartHistory: patient.medicalHistory.join("; "),
      }),
    }));
  };

  const fillFromNote = (noteId: string) => {
    setSourceNoteId(noteId);
    applySignedNote(noteId, includeAssessment);
  };

  // A signed visit can start the letter. Assessment stays off until the clinician ticks it. The plan is never copied.
  useEffect(() => {
    const id = pendingDraft.sourceNoteId;
    if (!id || !patient) return;
    if (notesError) { pendingDraft.sourceNoteId = null; return; }
    if (!signedNotes.length) return;
    const found = signedNotes.find((item) => item.id === id);
    pendingDraft.sourceNoteId = null;
    if (!found) return;
    setIncludeAssessment(false);
    setSourceNoteId(id);
    const pulled = referralFromNote(found, { includeAssessment: false });
    setForm((prev) => ({
      ...prev,
      reason: pulled.reason || prev.reason,
      history: referralHistoryFromNote({
        reported: pulled.reported,
        assessment: '',
        assessmentHeading: ui("Assessment from that note"),
        chartHistory: patient.medicalHistory.join("; "),
      }),
    }));
  }, [signedNotes, notesError, patient, pendingDraft, ui]);

  // A new draft from a saved copy keeps the note only while that note is still signed on this chart.
  // It does not copy the note again. The saved letter text is already what the clinician wrote.
  useEffect(() => {
    const id = pendingSavedSource.current;
    if (!id) return;
    if (notesError) { pendingSavedSource.current = null; return; }
    if (!signedNotes.length) return;
    pendingSavedSource.current = null;
    if (signedNotes.some(note => note.id === id)) setSourceNoteId(id);
  }, [signedNotes, notesError]);

  useEffect(() => {
    if (draft.notice?.source !== 'missing') { missingSourceCleared.current = false; return; }
    if (missingSourceCleared.current) return;
    missingSourceCleared.current = true;
    setSourceNoteId(null);
  }, [draft.notice]);

  const specialtyName = form.specialty === OTHER ? form.specialtyOther.trim() : form.specialty;
  const senderName = profile?.fullName.trim() ?? "";

  const generate = () => {
    if (letter?.edited && !window.confirm(ui("Writing the letter again replaces your changes to it. Continue?"))) return;
    const missing = referralLetterProblems({
      sender: { name: senderName },
      recipient: { specialty: specialtyName },
      patient: { name: patient ? `${patient.firstName} ${patient.lastName}` : "" },
      reason: form.reason,
    });
    const messages = missing.map((problem) =>
      problem === "patient"
        ? ui("Choose the patient.")
        : problem === "specialty"
          ? ui("Choose the specialty to refer to.")
          : problem === "reason"
            ? ui("Say why the patient is being referred.")
            : ui("Add your name in Settings first, so the letter can be signed."),
    );
    setProblems(messages);
    if (missing.length > 0 || !patient) return;

    const now = new Date();
    const dob = patient.dateOfBirth ? toCalendarDate(patient.dateOfBirth) : undefined;
    setLetter({
      text: buildReferralLetter({
        language: form.language,
        now,
        sender: { name: senderName, specialty: profile?.specialty, licence: profile?.licenceNumber },
        recipient: { specialty: specialtyName, doctor: form.doctor },
        patient: { name: `${patient.firstName} ${patient.lastName}`, dateOfBirth: dob },
        urgency: form.urgency,
        reason: form.reason,
        history: form.history,
        allergies: splitList(form.allergies),
        medications: splitList(form.medications),
        investigations: form.investigations,
        includedDocuments: attachmentIds.map(id => documents.find(doc => doc.id === id)?.file_name ?? '').filter(Boolean),
      }),
      patientId: patient.id,
      patientName: `${patient.firstName} ${patient.lastName}`,
      specialty: specialtyName,
      doctor: form.doctor.trim(),
      writtenAt: now,
      language: form.language,
      edited: false,
    });
  };

  const specialtyItems = [...REFERRAL_SPECIALTIES, OTHER];
  const loading = patients === null && !patientsError;
  const noPatients = patients !== null && patients.length === 0;

  return (
    <div className="flex-1 flex flex-col p-4 md:p-6 overflow-y-auto">
      {workbenchSeed&&<WorkbenchDraftImport seed={workbenchSeed} patientId={form.patientId} empty={!letter?.text.trim()&&!form.reason.trim()&&!form.history.trim()} busy={!patient||draft.status==='saving'||!!draft.conflict} onApply={text=>setLetter(previous=>previous?.text.trim()?previous:{text,patientId:form.patientId,patientName:patient?`${patient.firstName} ${patient.lastName}`:'',specialty:form.specialty,doctor:form.doctor,writtenAt:new Date(),language:form.language,edited:true})}/>}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground">{ui("Referral Letters")}</h1>
        <p className="text-muted-foreground">{ui("Write a referral letter to a specialist from a patient's chart.")}</p>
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
                <Label htmlFor="referral-patient">{ui("Select Patient")}</Label>
                <Select value={form.patientId} onValueChange={choosePatient} disabled={loading || noPatients}>
                  <SelectTrigger id="referral-patient">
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

              {patient && (
                <div className="space-y-2">
                  <Label htmlFor="referral-note">{ui("Fill the reason and history from a signed note (optional)")}</Label>
                  <Select key={form.patientId} value={linkedNote?.id ?? ''} onValueChange={fillFromNote} disabled={signedNotes.length === 0}>
                    <SelectTrigger id="referral-note">
                      <SelectValue placeholder={signedNotes.length === 0 ? ui("No signed notes for this patient") : ui("Choose a signed note...")} />
                    </SelectTrigger>
                    <SelectContent>
                      {signedNotes.map((n) => (
                        <SelectItem key={n.id} value={n.id}>
                          {formatDocumentDate(n.createdAt)} — {n.chiefComplaint || ui("No chief complaint")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {notesError && <p className="text-sm text-destructive" role="alert">{ui("Signed notes could not be loaded: {reason}", { reason: notesError })}</p>}
                  <p className="text-xs text-muted-foreground">{ui("The reason is the chief complaint. Reported history is copied. The assessment is included only when you tick the box. The plan is never copied.")}</p>
                  {sourceNoteId && linkedNote && (
                    <p className="text-sm text-muted-foreground">{ui("Started from the signed note of {date}. The plan is not copied.", { date: formatDocumentDate(linkedNote.createdAt) })}</p>
                  )}
                  {sourceNoteId && notesReady && !notesError && !linkedNote && (
                    <p className="text-sm text-muted-foreground">{ui("Started from a signed note. The plan is not copied.")}</p>
                  )}
                  {sourceNoteId && onOpenNote && (
                    <Button type="button" variant="outline" size="sm" onClick={() => {
                      const noteId = sourceNoteId;
                      void unsavedWork.request(() => onOpenNote(noteId));
                    }}>{ui("Open the signed note")}</Button>
                  )}
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={includeAssessment}
                      disabled={!sourceNoteId}
                      onChange={(event) => {
                        const include = event.target.checked;
                        setIncludeAssessment(include);
                        if (sourceNoteId) applySignedNote(sourceNoteId, include);
                      }}
                    />
                    <span>{ui("Include the assessment from that note")}</span>
                  </label>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">{ui("Referral Details")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="referral-specialty">{ui("Refer to specialty")} *</Label>
                  <Select value={form.specialty} onValueChange={(value) => update("specialty", value)}>
                    <SelectTrigger id="referral-specialty">
                      <SelectValue placeholder={ui("Choose...")} />
                    </SelectTrigger>
                    <SelectContent>
                      {specialtyItems.map((name) => (
                        <SelectItem key={name} value={name}>
                          {name === OTHER ? ui("Other") : specialtyLabel(name, ui)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="referral-doctor">{ui("Specific doctor (optional)")}</Label>
                  <Input id="referral-doctor" placeholder={ui("Dr. Smith")} value={form.doctor} onChange={(e) => update("doctor", e.target.value)} />
                </div>
              </div>

              {form.specialty === OTHER && (
                <div className="space-y-2">
                  <Label htmlFor="referral-specialty-other">{ui("Which specialty?")}</Label>
                  <Input id="referral-specialty-other" value={form.specialtyOther} onChange={(e) => update("specialtyOther", e.target.value)} />
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="referral-urgency">{ui("Urgency")}</Label>
                  <Select value={form.urgency} onValueChange={(value) => update("urgency", value as ReferralUrgency)}>
                    <SelectTrigger id="referral-urgency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {REFERRAL_URGENCIES.map((value) => (
                        <SelectItem key={value} value={value}>
                          {value === "routine" ? ui("Routine") : value === "soon" ? ui("Soon (within 2 weeks)") : ui("Urgent (within 48 hours)")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="referral-language">{ui("Letter language")}</Label>
                  <Select value={form.language} onValueChange={(value) => update("language", value as LetterLanguage)}>
                    <SelectTrigger id="referral-language">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LETTER_LANGUAGES.map((value) => (
                        <SelectItem key={value} value={value}>
                          {LETTER_LANGUAGE_NAMES[value]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="referral-reason">{ui("Reason for referral")} *</Label>
                <Textarea id="referral-reason" placeholder={ui("Describe the primary reason for this referral...")} value={form.reason} onChange={(e) => update("reason", e.target.value)} rows={3} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="referral-history">{ui("Relevant history")}</Label>
                <Textarea id="referral-history" value={form.history} onChange={(e) => update("history", e.target.value)} rows={3} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="referral-allergies">{ui("Allergies")}</Label>
                  <Textarea id="referral-allergies" value={form.allergies} onChange={(e) => update("allergies", e.target.value)} rows={2} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="referral-medications">{ui("Current medications")}</Label>
                  <Textarea id="referral-medications" value={form.medications} onChange={(e) => update("medications", e.target.value)} rows={2} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">{ui("Allergies, medications and history come from the chart. Check them before the letter goes out.")}</p>
              <div className="flex flex-wrap gap-2">
                <LetterheadButton />
                <RecipientDirectory onUse={item => { setContact(item); update('doctor', item.name); }} />
              </div>
              {contact && <p className="text-sm">{contact.name}{contact.fax ? ` · ${contact.fax}` : ` · ${ui('No fax number on file')}`}</p>}
              <AttachmentChooser documents={documents} selected={attachmentIds} onChange={setAttachmentIds} />
              <LetterTemplateInsert templates={templatesForDocument(templates, 'referral_letter')} patient={patient} canInsert={Boolean(letter)} onInsert={(text, template) => {
                setTemplateRef({ id: template.id, version: template.version, name: template.name });
                setLetter(current => current ? { ...current, text, edited: true } : current);
              }} />
              <div className="space-y-2">
                <Label htmlFor="referral-investigations">{ui("Investigations and results")}</Label>
                <Textarea id="referral-investigations" placeholder={ui("Results to include in the letter. Nothing is attached automatically.")} value={form.investigations} onChange={(e) => update("investigations", e.target.value)} rows={2} />
              </div>

              {problems.length > 0 && (
                <ul className="list-disc pl-5 text-sm text-destructive" role="alert">
                  {problems.map((message) => <li key={message}>{message}</li>)}
                </ul>
              )}

              <SignatureChoice applied={applySignature} onChange={setApplySignature} />
              <DraftBanner status={draft.status} conflict={draft.conflict} notice={draft.notice} available={draft.available} onResume={id => void draft.resume(id)} onRetry={() => void draft.retry()} onDiscard={() => void draft.discard()} onReload={() => void draft.reload()} />
              <Button variant="medical" onClick={generate} className="w-full" disabled={profile === null && !profileError}>
                <Sparkles className="w-4 h-4 mr-2" />
                {letter ? ui("Write the letter again") : ui("Write the letter")}
              </Button>
            </CardContent>
          </Card>
        </div>

        <LetterReleaseCard
          document={letter}
          onTextChange={(text) => setLetter((prev) => (prev ? { ...prev, text, edited: true } : prev))}
          auditKind="referral_letter"
          auditDetail={letter ? { specialty: letter.specialty } : undefined}
          subjectLine={chartCopy?.title ?? ''}
          fileName={chartCopy?.fileName ?? ''}
          printTitle={ui("Referral letter")}
          faxSubject={letter ? `Referral: ${letter.patientName} → ${letter.specialty}` : ""}
          faxRecipient={chartCopy?.recipient ?? ''}
          faxKind="referral"
          defaultFax={contact?.fax ?? ''}
          referralId={referralId}
          writtenKey={letter?.writtenAt.getTime()}
          emptyTitle={ui("No letter yet")}
          emptyHint={ui("Choose a patient, fill in the details and select Write the letter.")}
          persistChartCopy={chartCopy ? saveChartCopy : undefined}
          chartCopyKey={chartCopy ? JSON.stringify(chartCopy) : undefined}
          documentsIncluded={attachmentIds.length}
        />
        {letter && <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void (async () => {
            if (!draft.draftId) await draft.retry();
            const id = draft.draftId;
            if (!id) return;
            const result = await apiPost<{ pdfBase64: string; fileName: string; draft: boolean }>('/clinical/letters/preview-pdf', { patientId: letter.patientId, id });
            if (!result.data) return;
            const bytes = Uint8Array.from(atob(result.data.pdfBase64), char => char.charCodeAt(0));
            setPdfDraft(true);
            setPdfUrl(URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })));
          })()}>{ui('Preview PDF')}</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void (async () => {
            const saved = await saveChartCopy();
            const result = await apiPost<{ pdfBase64: string; fileName: string }>('/clinical/letters/pdf', { patientId: letter.patientId, id: saved.id });
            if (result.data) downloadBase64(result.data.fileName, result.data.pdfBase64);
          })()}>{ui('Download PDF')}</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void (async () => {
            const saved = await saveChartCopy();
            const idempotencyKey = referralKeys.current.get(saved.id) ?? crypto.randomUUID();
            referralKeys.current.set(saved.id, idempotencyKey);
            const created = await apiPost<{ id: string }>('/clinical/letters/start-referral', { patientId: letter.patientId, letterId: saved.id, idempotencyKey });
            if (created.data) setReferralId(created.data.id);
          })()}>{ui('Start referral from this letter')}</Button>
          <EmrLetterCopy patientName={letter.patientName} title={`${letter.patientName} ${letter.specialty}`} text={letter.text} date={letter.writtenAt.toISOString().slice(0, 10)} />
        </div>}
        {referralId && <p role="status" className="text-sm">{ui('Referral recorded on the chart. It has not been sent.')}</p>}
        {pdfUrl && <div className="space-y-2">
          {pdfDraft && <p className="text-sm">{ui('This preview is a draft, not a saved chart copy.')}</p>}
          <iframe title={ui('PDF preview')} src={pdfUrl} className="h-[70vh] w-full rounded border" />
          <Button type="button" variant="outline" size="sm" onClick={() => { URL.revokeObjectURL(pdfUrl); setPdfUrl(null); }}>{ui('Close preview')}</Button>
        </div>}
      </div>

    </div>
  );
}
