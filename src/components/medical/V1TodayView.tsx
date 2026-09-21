import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, FileText, MessageSquare, Plus, Sparkles, Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/lib/api/client";
import { isViewEnabled } from "@/lib/viewReadiness";
import { useAuth } from "@/hooks/useAuth";
import type { ViewType } from "@/types/medical";
import { OnboardingChecklist } from "./OnboardingChecklist";
import { NewConsultationDialog } from "./NewConsultationDialog";

interface V1TodayViewProps {
  onNavigate: (view: ViewType) => void;
  onStartNewConsultation: (patient: {
    id: string;
    firstName: string;
    lastName: string;
    externalReference?: string;
  }) => void;
  onOpenAssistant: () => void;
}

interface TodayState {
  notesNeedingReview: number;
  recentConsultations: number;
  notifications: number;
}

const EMPTY_STATE: TodayState = { notesNeedingReview: 0, recentConsultations: 0, notifications: 0 };

export function V1TodayView({ onNavigate, onStartNewConsultation, onOpenAssistant }: V1TodayViewProps) {
  const { user } = useAuth();
  const [state, setState] = useState<TodayState>(EMPTY_STATE);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [newConsultOpen, setNewConsultOpen] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setLoadError(false);
      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);
      const [notesResult, consultResult, alertsResult] = await Promise.all([
        api.from("patient_notes").select("id, status").eq("physician_id", user.id).in("status", ["draft", "pending_review"]),
        api.from("patient_notes").select("id").eq("physician_id", user.id).gte("updated_at", weekAgo.toISOString()),
        api.from("clinical_alerts").select("id").eq("physician_id", user.id).eq("is_dismissed", false),
      ]);
      if (cancelled) return;
      if (notesResult.error || consultResult.error || alertsResult.error) {
        setLoadError(true);
        setLoading(false);
        return;
      }
      setState({
        notesNeedingReview: notesResult.data?.length ?? 0,
        recentConsultations: consultResult.data?.length ?? 0,
        notifications: alertsResult.data?.length ?? 0,
      });
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const doctorName = String(user?.user_metadata?.full_name || user?.email?.split("@")[0] || "Doctor").replace(/^dr\.?\s+/i, "");

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-8">
      <div className="mx-auto max-w-5xl space-y-8">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.18em] text-primary">Today</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground md:text-3xl">Hello, Dr. {doctorName}</h1>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            Start a consultation, record the encounter, let GPTDoc structure the documentation, and ask the AI Assistant clinical questions when you need them.
          </p>
        </div>

        <OnboardingChecklist onNavigate={onNavigate} />

        {loadError && (
          <div className="flex gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" />
            Today’s clinical summary could not be loaded. Your records have not been changed.
          </div>
        )}

        <section aria-labelledby="primary-actions-heading" className="grid gap-4 md:grid-cols-2">
          <h2 id="primary-actions-heading" className="sr-only">Primary actions</h2>
          <Card className="border-primary/30 bg-primary/5 shadow-sm">
            <CardContent className="flex h-full flex-col gap-4 p-6">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                <Plus className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="flex-1">
                <h3 className="text-xl font-semibold">Start a New Consultation</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  Enter a patient reference and begin recording. No schedule or pre-created patient record required.
                </p>
              </div>
              <Button variant="medical" size="lg" className="min-h-12 w-full gap-2 text-base" onClick={() => setNewConsultOpen(true)}>
                <Stethoscope className="h-5 w-5" />
                New Consultation
              </Button>
            </CardContent>
          </Card>

          <Card className="border-border shadow-sm">
            <CardContent className="flex h-full flex-col gap-4 p-6">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                <Sparkles className="h-6 w-6 text-primary" aria-hidden="true" />
              </div>
              <div className="flex-1">
                <h3 className="text-xl font-semibold">AI Assistant</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  Ask medical and clinical questions. Inside a consultation, the assistant can use that encounter’s transcript and note.
                </p>
              </div>
              <Button variant="outline" size="lg" className="min-h-12 w-full gap-2 text-base" onClick={onOpenAssistant}>
                <MessageSquare className="h-5 w-5" />
                Open AI Assistant
              </Button>
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="attention-heading">
          <h2 id="attention-heading" className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">Needs attention</h2>
          <div className="grid gap-3 md:grid-cols-3">
            <AttentionItem icon={FileText} label="Notes awaiting review" count={loading ? 0 : state.notesNeedingReview} onClick={() => onNavigate("notes")} />
            <AttentionItem icon={Stethoscope} label="Consultations this week" count={loading ? 0 : state.recentConsultations} onClick={() => onNavigate("voice-notes")} />
            {isViewEnabled("notifications") && (
              <AttentionItem icon={MessageSquare} label="Important notifications" count={loading ? 0 : state.notifications} onClick={() => onNavigate("notifications")} />
            )}
          </div>
        </section>
      </div>

      <NewConsultationDialog
        open={newConsultOpen}
        onOpenChange={setNewConsultOpen}
        onStarted={onStartNewConsultation}
      />
    </div>
  );
}

function AttentionItem({
  icon: Icon,
  label,
  count,
  onClick,
}: {
  icon: typeof FileText;
  label: string;
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-20 items-center gap-3 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/30 hover:bg-muted/30"
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted">
        {count ? <Icon className="h-5 w-5 text-primary" /> : <CheckCircle2 className="h-5 w-5 text-success" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xl font-semibold">{count}</span>
        <span className="block text-sm text-muted-foreground">{label}</span>
      </span>
    </button>
  );
}
