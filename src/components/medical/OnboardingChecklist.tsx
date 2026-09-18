import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import {
  CheckCircle2,
  Circle,
  X,
  UserPlus,
  FileText,
  Mic,
  History,
  Sparkles,
  Loader2,
} from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { ViewType } from "@/types/medical";

interface OnboardingChecklistProps {
  onNavigate: (view: ViewType) => void;
}

// Existing JSON keys are retained so current users do not lose progress.
type StepId = "profile" | "patient" | "voice" | "note" | "evidence";

const STEPS: {
  id: StepId;
  title: string;
  description: string;
  icon: typeof UserPlus;
  view: ViewType;
}[] = [
  { id: "profile", title: "Complete your profile", description: "Add your name, specialty, and preferences.", icon: UserPlus, view: "settings" },
  { id: "patient", title: "Add your first patient", description: "Or load a sample patient with one click below.", icon: UserPlus, view: "patients" },
  { id: "voice", title: "Start your first consultation", description: "Record or dictate a consultation in GPTDoc.", icon: Mic, view: "voice-notes" },
  { id: "note", title: "Generate your first clinical note", description: "Turn the consultation into structured documentation.", icon: FileText, view: "voice-notes" },
  { id: "evidence", title: "Review your consultation", description: "Review and finalize the generated note.", icon: History, view: "notes" },
];

export function OnboardingChecklist({ onNavigate }: OnboardingChecklistProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [completed, setCompleted] = useState<Record<string, boolean>>({});
  const [dismissed, setDismissed] = useState(false);
  const [seededPatientId, setSeededPatientId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    (async () => {
      const { data } = await api
        .from("onboarding_progress")
        .select("completed, dismissed, seeded_patient_id")
        .eq("user_id", user.id)
        .maybeSingle();
      const stored = (data?.completed as Record<string, boolean>) ?? {};
      const seededId = data?.seeded_patient_id ?? null;
      const [profileResult, patientsResult, notesResult] = await Promise.all([
        api.from("profiles").select("full_name, specialty").eq("user_id", user.id).maybeSingle(),
        api.from("patients").select("id").eq("physician_id", user.id).is("archived_at", null).limit(1),
        api.from("patient_notes").select("id, patient_id, status, transcript, audio_path").eq("physician_id", user.id),
      ]);
      const clinicalNotes = (notesResult.data ?? []).filter((note) => note.patient_id !== seededId);
      const detected = {
        profile: Boolean(profileResult.data?.full_name && profileResult.data?.specialty),
        patient: Boolean(patientsResult.data?.length),
        voice: clinicalNotes.some((note) => Boolean(note.transcript || note.audio_path)),
        note: clinicalNotes.length > 0,
        evidence: clinicalNotes.some((note) => note.status === "approved"),
      };
      const nextCompleted = Object.fromEntries(
        Object.entries(detected).map(([key, value]) => [key, value || Boolean(stored[key])]),
      );
      setCompleted(nextCompleted);
      if (data) {
        setDismissed(!!data.dismissed);
        setSeededPatientId(seededId);
      }
      if (JSON.stringify(nextCompleted) !== JSON.stringify(stored)) {
        await api.from("onboarding_progress").upsert({ user_id: user.id, completed: nextCompleted, dismissed: !!data?.dismissed, seeded_patient_id: seededId });
      }
      setLoading(false);
    })();
  }, [user]);

  const persist = async (next: Partial<{ completed: Record<string, boolean>; dismissed: boolean; seeded_patient_id: string | null }>) => {
    if (!user) return;
    await api.from("onboarding_progress").upsert({
      user_id: user.id,
      completed: next.completed ?? completed,
      dismissed: next.dismissed ?? dismissed,
      seeded_patient_id: "seeded_patient_id" in next ? next.seeded_patient_id : seededPatientId,
    });
  };

  const handleDismiss = async () => {
    setDismissed(true);
    await persist({ dismissed: true });
  };

  const handleSeed = async () => {
    if (!user) return;
    setSeeding(true);
    try {
      const { data: patient, error } = await api
        .from("patients")
        .insert({
          physician_id: user.id,
          first_name: "Sample",
          last_name: "Patient",
          date_of_birth: "1985-06-15",
          gender: "female",
          email: "sample.patient@example.com",
          phone: "+1-555-0100",
          allergies: ["Penicillin"],
          medical_history: ["Hypertension"],
          current_medications: ["Lisinopril 10mg daily"],
        })
        .select("id")
        .single();
      if (error) throw error;

      // `patient_notes` has no title/content — the note body is `notes` and the
      // heading is `chief_complaint`. Writing the wrong two columns failed the
      // whole insert, and nothing checked the error, so onboarding created the
      // sample patient and silently no sample note.
      const { error: noteError } = await api.from("patient_notes").insert({
        physician_id: user.id,
        patient_id: patient.id,
        patient_name: "Sample Patient",
        chief_complaint: "Routine follow-up",
        notes: "S: Patient presents for routine follow-up.\nO: Vitals stable.\nA: Well-controlled HTN.\nP: Continue current regimen; recheck in 3 months.",
        status: "draft",
      });
      if (noteError) throw noteError;

      setSeededPatientId(patient.id);
      const next = { ...completed, patient: true };
      setCompleted(next);
      await persist({ completed: next, seeded_patient_id: patient.id });
      toast({ title: "Sample patient added", description: "Sample Patient is now in your list." });
    } catch (e) {
      toast({ title: "Could not add sample", description: e.message, variant: "destructive" });
    } finally {
      setSeeding(false);
    }
  };

  const handleRemoveSeed = async () => {
    if (!user || !seededPatientId) return;
    setSeeding(true);
    try {
      // Unchecked, a refused delete still cleared seeded_patient_id and reported
      // removal — so the sample patient stayed in the list with nothing left
      // pointing at it, and the checklist could never offer to remove it again.
      const { error } = await api
        .from("patients")
        .delete()
        .eq("id", seededPatientId)
        .eq("physician_id", user.id);
      if (error) {
        toast({ title: "Could not remove the sample patient", description: error.message, variant: "destructive" });
        return;
      }
      setSeededPatientId(null);
      await persist({ seeded_patient_id: null });
      toast({ title: "Sample patient removed" });
    } finally {
      setSeeding(false);
    }
  };

  if (loading || dismissed) return null;
  const doneCount = STEPS.filter((s) => completed[s.id]).length;
  if (doneCount === STEPS.length) return null;
  const pct = Math.round((doneCount / STEPS.length) * 100);

  return (
    <Card className="border-primary/30 bg-gradient-to-br from-primary/5 to-transparent">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-primary" />
            <CardTitle className="text-base sm:text-lg">Get set up in a few minutes</CardTitle>
            <Badge variant="secondary" className="ml-1">{doneCount}/{STEPS.length}</Badge>
          </div>
          <Button variant="ghost" size="icon" onClick={handleDismiss} aria-label="Dismiss">
            <X className="w-4 h-4" />
          </Button>
        </div>
        <Progress value={pct} className="h-1.5 mt-2" />
      </CardHeader>
      <CardContent className="space-y-2">
        {STEPS.map((step) => {
          const done = !!completed[step.id];
          const Icon = step.icon;
          return (
            <div key={step.id} className="flex items-start gap-3 p-2 rounded-md hover:bg-muted/50 transition-colors">
              <span className="mt-0.5 shrink-0" aria-label={done ? "Complete" : "Not complete"}>
                {done ? <CheckCircle2 className="w-5 h-5 text-primary" /> : <Circle className="w-5 h-5 text-muted-foreground" />}
              </span>
              <div className="flex-1 min-w-0">
                <div className={`text-sm font-medium ${done ? "line-through text-muted-foreground" : "text-foreground"}`}>{step.title}</div>
                <div className="text-xs text-muted-foreground">{step.description}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {step.id === "patient" && (
                  seededPatientId ? (
                    <Button size="sm" variant="ghost" onClick={handleRemoveSeed} disabled={seeding}>
                      {seeding ? <Loader2 className="w-3 h-3 animate-spin" /> : "Remove sample"}
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={handleSeed} disabled={seeding}>
                      {seeding ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <UserPlus className="w-3 h-3 mr-1" />}
                      Load sample
                    </Button>
                  )
                )}
                <Button size="sm" variant="ghost" onClick={() => onNavigate(step.view)}>
                  <Icon className="w-3 h-3 mr-1" /> Open
                </Button>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
