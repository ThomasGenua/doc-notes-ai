import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Copy, Download, FileSignature, Loader2, Printer, Send, Sparkles } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useToast } from "@/hooks/use-toast";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import type { Patient, PatientNote } from "@/types/medical";
import { fetchPatients, type PatientsClient } from "@/lib/patientRows";
import { toCalendarDate } from "@/lib/calendarDate";
import { formatDocumentDate } from "@/lib/clinicTime";
import { escapeHtml } from "@/lib/htmlEscape";
import { noteFromRow, type PatientNoteRow } from "@/lib/noteRow";
import { noteBodyTextForRole, splitNoteBody } from "@/lib/noteBody";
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
import { FaxSendDialog } from "./FaxSendDialog";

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

export function ReferralLetterView() {
  const ui = useUiTranslation();
  const { user } = useAuth();
  // The id, not the object: effects keyed on the object re-run whenever the auth
  // provider hands back a new one.
  const userId = user?.id ?? null;
  const { toast } = useToast();
  const { logAction } = useAuditLog();

  const [patients, setPatients] = useState<Patient[] | null>(null);
  const [patientsError, setPatientsError] = useState<string | null>(null);
  const [profile, setProfile] = useState<{ fullName: string; specialty: string; licenceNumber: string } | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [signedNotes, setSignedNotes] = useState<PatientNote[]>([]);
  const [notesError, setNotesError] = useState<string | null>(null);

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [letter, setLetter] = useState<WrittenLetter | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [faxOpen, setFaxOpen] = useState(false);
  const [working, setWorking] = useState(false);

  const loadPatients = useCallback(async () => {
    if (!userId) return;
    setPatientsError(null);
    // Active charts only, every page of them: an archived chart is not somebody
    // to write to a specialist about, and the list stopped at 1,000.
    const { data, error } = await fetchPatients(supabase as unknown as PatientsClient, userId);
    if (error || !data) {
      setPatientsError(error?.message ?? "Patients could not be loaded");
      return;
    }
    setPatients(data);
  }, [userId]);

  const loadProfile = useCallback(async () => {
    if (!userId) return;
    setProfileError(null);
    const { data, error } = await supabase
      .from("profiles")
      .select("full_name, specialty, license_number")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      setProfileError(error.message);
      return;
    }
    setProfile({
      fullName: data?.full_name ?? "",
      specialty: data?.specialty ?? "",
      licenceNumber: data?.license_number ?? "",
    });
  }, [userId]);

  useEffect(() => {
    void loadPatients();
    void loadProfile();
  }, [loadPatients, loadProfile]);

  const patient = useMemo(() => patients?.find((p) => p.id === form.patientId) ?? null, [patients, form.patientId]);

  // The patient's signed notes, so a letter can start from a visit rather than a blank box.
  useEffect(() => {
    setSignedNotes([]);
    setNotesError(null);
    if (!form.patientId || !userId) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase
        .from("patient_notes")
        .select("*")
        .eq("patient_id", form.patientId)
        .not("signed_at", "is", null)
        .order("created_at", { ascending: false })
        .limit(20);
      if (cancelled) return;
      if (error) {
        setNotesError(error.message);
        return;
      }
      setSignedNotes(((data ?? []) as PatientNoteRow[]).map(noteFromRow));
    })();
    return () => {
      cancelled = true;
    };
  }, [form.patientId, userId]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const choosePatient = (patientId: string) => {
    if (patientId === form.patientId) return;
    if (letter && !window.confirm(ui("Choosing another patient clears the letter for {name}. Continue?", { name: letter.patientName }))) {
      return;
    }
    const chosen = patients?.find((p) => p.id === patientId);
    if (!chosen) return;
    setLetter(null);
    setProblems([]);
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

  const fillFromNote = (noteId: string) => {
    const note = signedNotes.find((n) => n.id === noteId);
    if (!note || !patient) return;
    const assessment = noteBodyTextForRole(splitNoteBody(note.notes, note.sections), "assessment").trim();
    setForm((prev) => ({
      ...prev,
      reason: note.chiefComplaint || prev.reason,
      history: [assessment, patient.medicalHistory.join("; ")].filter(Boolean).join("\n\n"),
    }));
  };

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

  /**
   * Every way the letter leaves the screen is a disclosure, recorded before it
   * is made: a letter that cannot be recorded does not go out (useAuditLog).
   * The patient is the one the letter was written for, never the form's.
   */
  const recordDisclosure = async (method: "copy" | "download" | "print"): Promise<boolean> => {
    if (!letter) return false;
    return logAction({
      action: "export",
      tableName: "patients",
      recordId: letter.patientId,
      patientId: letter.patientId,
      patientName: letter.patientName,
      newValues: { document: "referral_letter", method, specialty: letter.specialty },
    });
  };
  const notRecorded = () =>
    toast({
      title: ui("Letter not released"),
      description: ui("The disclosure could not be recorded, so the letter was not released."),
      variant: "destructive",
    });

  const copy = async () => {
    if (!letter || working) return;
    setWorking(true);
    try {
      if (!(await recordDisclosure("copy"))) return void notRecorded();
      await navigator.clipboard.writeText(letter.text);
      toast({ title: ui("Letter copied") });
    } catch {
      toast({ title: ui("Could not copy"), description: ui("Select the letter and copy it by hand."), variant: "destructive" });
    } finally {
      setWorking(false);
    }
  };

  const download = async () => {
    if (!letter || working) return;
    setWorking(true);
    try {
      if (!(await recordDisclosure("download"))) return void notRecorded();
      const url = URL.createObjectURL(new Blob([letter.text], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = referralFileName(letter.patientName, letter.writtenAt);
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      setWorking(false);
    }
  };

  const print = async () => {
    if (!letter || working) return;
    // Opened inside the click, before anything is awaited: a popup blocker only
    // allows a window a user gesture opened, and the audit write is asynchronous.
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast({ title: ui("Print window blocked"), description: ui("Allow pop-ups for this site, then try again."), variant: "destructive" });
      return;
    }
    setWorking(true);
    try {
      if (!(await recordDisclosure("print"))) {
        printWindow.close();
        return void notRecorded();
      }
      printWindow.document.write(
        `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(ui("Referral letter"))}</title>` +
          `<style>body{font-family:Georgia,serif;font-size:13pt;line-height:1.5;margin:2cm;white-space:pre-wrap}</style>` +
          `</head><body>${escapeHtml(letter.text)}</body></html>`,
      );
      printWindow.document.close();
      printWindow.focus();
      printWindow.print();
    } finally {
      setWorking(false);
    }
  };

  const specialtyItems = [...REFERRAL_SPECIALTIES, OTHER];
  const loading = patients === null && !patientsError;
  const noPatients = patients !== null && patients.length === 0;

  return (
    <div className="flex-1 flex flex-col p-4 md:p-6 overflow-y-auto">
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
                  <Select onValueChange={fillFromNote} disabled={signedNotes.length === 0}>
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
                      <SelectValue placeholder={ui("Select specialty")} />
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
              <div className="space-y-2">
                <Label htmlFor="referral-investigations">{ui("Investigations and results")}</Label>
                <Textarea id="referral-investigations" placeholder={ui("Results to include in the letter. Nothing is attached automatically.")} value={form.investigations} onChange={(e) => update("investigations", e.target.value)} rows={2} />
              </div>

              {problems.length > 0 && (
                <ul className="list-disc pl-5 text-sm text-destructive" role="alert">
                  {problems.map((message) => <li key={message}>{message}</li>)}
                </ul>
              )}

              <Button variant="medical" onClick={generate} className="w-full" disabled={profile === null && !profileError}>
                <Sparkles className="w-4 h-4 mr-2" />
                {letter ? ui("Write the letter again") : ui("Write the letter")}
              </Button>
            </CardContent>
          </Card>
        </div>

        <Card className="flex flex-col">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              <FileSignature className="w-5 h-5 text-primary" />
              {ui("Letter Preview")}
            </CardTitle>
            {letter && (
              <p className="text-sm text-muted-foreground" data-testid="letter-subject">
                {ui("Letter for {patient} to {specialty}", { patient: letter.patientName, specialty: specialtyLabel(letter.specialty, ui) })}
              </p>
            )}
          </CardHeader>
          <CardContent className="flex-1 space-y-3">
            {letter ? (
              <>
                <Label htmlFor="referral-letter-text" className="sr-only">{ui("Letter text")}</Label>
                <Textarea
                  id="referral-letter-text"
                  className="min-h-[24rem] font-sans text-sm"
                  value={letter.text}
                  onChange={(e) => setLetter((prev) => (prev ? { ...prev, text: e.target.value, edited: true } : prev))}
                />
                <p className="text-xs text-muted-foreground">{ui("This is a draft. Read it and change anything before it leaves; nothing is attached to it.")}</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => void copy()} disabled={working}>
                    <Copy className="w-4 h-4 mr-2" />{ui("Copy")}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void download()} disabled={working}>
                    <Download className="w-4 h-4 mr-2" />{ui("Download")}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void print()} disabled={working}>
                    {working ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Printer className="w-4 h-4 mr-2" />}{ui("Print")}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setFaxOpen(true)} disabled={working}>
                    <Send className="w-4 h-4 mr-2" />{ui("Fax")}
                  </Button>
                </div>
              </>
            ) : (
              <div className="h-full min-h-[16rem] flex flex-col items-center justify-center text-muted-foreground text-center">
                <FileSignature className="w-16 h-16 mb-4 opacity-30" />
                <p className="text-lg font-medium">{ui("No letter yet")}</p>
                <p className="text-sm">{ui("Choose a patient, fill in the details and select Write the letter.")}</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {letter && (
        <FaxSendDialog
          open={faxOpen}
          onOpenChange={setFaxOpen}
          // The patient and text the letter was written for, not whatever the form shows now.
          subject={`Referral: ${letter.patientName} → ${letter.specialty}`}
          contentText={letter.text}
          patientId={letter.patientId}
          documentKind="referral"
          defaultRecipientName={letter.doctor || specialtyLabel(letter.specialty, ui)}
        />
      )}
    </div>
  );
}
