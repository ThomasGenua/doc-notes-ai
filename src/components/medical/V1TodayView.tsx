import { noteDisplayTitle } from '@/lib/noteTitle';
import { useAccountCapabilities } from '@/lib/accountCapabilities';
import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, FileText, MessageSquare, Plus, Sparkles, Stethoscope } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { SignalArt } from "@/components/SignalArt";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import type { ViewType } from "@/types/medical";
import { NewConsultationDialog } from "./NewConsultationDialog";

interface V1TodayViewProps {
  onNavigate: (view: ViewType) => void;
  onNewNote: () => void;
  onOpenNote: (id: string) => void;
  onStartNewConsultation: (patient: {
    id: string;
    firstName: string;
    lastName: string;
    externalReference?: string;
  }) => void;
  onOpenAssistant: () => void;
  onReplayTour?: () => void;
}

interface RecentItem {
  id: string;
  patientName: string;
  chiefComplaint: string | null;
  externalReference?: string | null;
  updatedAt: string;
  status: string | null;
}

interface TodayState {
  notesNeedingReview: number;
  consultationsToday: number;
  recent: RecentItem[];
}

const EMPTY_STATE: TodayState = { notesNeedingReview: 0, consultationsToday: 0, recent: [] };

export function V1TodayView({ onNavigate, onNewNote, onOpenNote, onStartNewConsultation, onOpenAssistant }: V1TodayViewProps) {
  const { scribe, clinicalDecision } = useAccountCapabilities();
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
      const startToday = new Date();
      startToday.setHours(0, 0, 0, 0);
      const [notesResult, recentResult, todayResult] = await Promise.all([
        api.from("patient_notes").select("id", { count: "exact", head: true }).eq("physician_id", user.id).in("status", ["draft", "soap_pending", "transcript_pending"]),
        api
          .from("patient_notes")
          .select("id, patient_name, chief_complaint, status, updated_at, patient_id")
          .eq("physician_id", user.id)
          .order("updated_at", { ascending: false })
          .limit(5),
        api
          .from("patient_notes")
          .select("id")
          .eq("physician_id", user.id)
          .gte("created_at", startToday.toISOString()),
      ]);
      if (cancelled) return;
      if (notesResult.error || recentResult.error || todayResult.error) {
        setLoadError(true);
        setLoading(false);
        return;
      }
      const patientIds = Array.from(
        new Set((recentResult.data ?? []).map((n: { patient_id?: string }) => n.patient_id).filter(Boolean)),
      ) as string[];
      const refByPatient: Record<string, string | null> = {};
      if (patientIds.length) {
        const { data: patients } = await api
          .from("patients")
          .select("id, external_reference")
          .eq("physician_id", user.id)
          .in("id", patientIds);
        for (const p of patients ?? []) {
          refByPatient[p.id] = p.external_reference ?? null;
        }
      }
      if (cancelled) return;
      setState({
        notesNeedingReview: notesResult.count ?? 0,
        consultationsToday: todayResult.data?.length ?? 0,
        recent: (recentResult.data ?? []).map((n: {
          id: string;
          patient_name: string;
          chief_complaint: string | null;
          status: string | null;
          updated_at: string;
          patient_id?: string;
        }) => ({
          id: n.id,
          patientName: n.patient_name,
          chiefComplaint: n.chief_complaint,
          externalReference: n.patient_id ? refByPatient[n.patient_id] : null,
          updatedAt: n.updated_at,
          status: n.status,
        })),
      });
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const name = String(user?.user_metadata?.full_name || user?.email?.split("@")[0] || "");
  const greeting = scribe ? "Hello, Dr. " + name.replace(/^dr\.?\s+/i, "") : name ? "Hello, " + name : "Hello";

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-8">
      <div className="mx-auto max-w-5xl space-y-8">
        <div className="today-banner">
          <SignalArt className="today-art" />
          <p className="eyebrow relative text-mint-ink">Today</p>
          <h1 className="relative mt-2 break-words font-display text-3xl font-semibold leading-tight tracking-tight md:text-4xl">{greeting}</h1>
          <p className="relative mt-2 max-w-xl leading-relaxed text-mint-ink">
            {scribe ? "Start a consultation, capture the encounter, and let GPTDoc structure your documentation." : "Write a note, organize it with AI, or check today’s schedule."}
          </p>
        </div>

        {loadError && (
          <div className="flex gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" />
            Today&apos;s clinical summary could not be loaded. Your records have not been changed.
          </div>
        )}

        <section aria-labelledby="primary-actions-heading" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-4">
          <h2 id="primary-actions-heading" className="sr-only">Primary actions</h2>
          <Card className="tone-mint border-mint-ink/20 bg-card">
            <CardContent className="flex h-full flex-col gap-4 p-6">
              <div className="icon-chip icon-chip-solid size-12">
                <Plus className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="flex-1">
                <h3 className="text-2xl font-semibold">{scribe ? "Start Consultation" : "Write a note"}</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  {scribe ? "Enter a patient reference and begin. No schedule or pre-created patient required." : "Enter a patient reference and type the details you want to document."}
                </p>
              </div>
              <Button variant="medical" size="lg" className="min-h-12 w-full gap-2 text-base" onClick={scribe ? () => setNewConsultOpen(true) : onNewNote}>
                {scribe ? <Stethoscope className="h-5 w-5" /> : <FileText className="h-5 w-5" />}
                {scribe ? "Start Consultation" : "New Note"}
              </Button>
            </CardContent>
          </Card>

          <Card className="tone-violet border-violet-ink/20 bg-violet-wash/55">
            <CardContent className="flex h-full flex-col gap-4 p-6">
              <div className="icon-chip icon-chip-solid size-12">
                <Sparkles className="size-6" aria-hidden="true" />
              </div>
              <div className="flex-1">
                <h3 className="text-2xl font-semibold">{clinicalDecision ? "Ask the AI Assistant" : "Schedule"}</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  {clinicalDecision ? "Get help with clinical questions, documentation, and the current consultation." : "View appointments and check patients in for their visits."}
                </p>
              </div>
              <Button variant="outline" size="lg" className="min-h-12 w-full gap-2 text-base" onClick={clinicalDecision ? onOpenAssistant : () => onNavigate("appointment-calendar")}>
                <MessageSquare className="h-5 w-5" />
                {clinicalDecision ? "AI Assistant" : "Open schedule"}
              </Button>
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="attention-heading">
          <h2 id="attention-heading" className="mb-3 text-xl font-semibold text-foreground">Needs attention</h2>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3">
            <AttentionItem
              icon={FileText}
              label="Notes awaiting review"
              count={loading ? 0 : state.notesNeedingReview}
              onClick={() => onNavigate("notes")}
            />
            <AttentionItem
              icon={Stethoscope}
              label={scribe ? "Consultations today" : "Notes today"}
              count={loading ? 0 : state.consultationsToday}
              onClick={() => onNavigate(scribe ? "voice-notes" : "notes")}
            />
            {clinicalDecision && <AttentionItem
              icon={FileText}
              label="View reports"
              count={loading ? 0 : state.recent.length}
              onClick={() => onNavigate("reports")}
            />}
          </div>
        </section>

        <section aria-labelledby="recent-heading">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 id="recent-heading" className="text-xl font-semibold text-foreground">
              {scribe ? "Recent consultations" : "Recent notes"}
            </h2>
            <Button type="button" variant="ghost" size="sm" onClick={() => onNavigate("notes")}>
              View all notes
            </Button>
          </div>
          {loading ? (
            <div role="status" className="space-y-2 rounded-2xl border bg-card p-4"><p className="text-sm text-muted-foreground">Loading…</p><Skeleton className="h-3 w-3/5" /><Skeleton className="h-3 w-2/5" /></div>
          ) : state.recent.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-input bg-card p-7 text-center text-sm text-muted-foreground">
              <div className="empty-illustration"><Stethoscope className="size-6" aria-hidden="true" /></div>
              {scribe ? "No consultations yet. Start one above to capture your first encounter." : "Your saved notes will appear here."}
            </div>
          ) : (
            <ul className="space-y-2">
              {state.recent.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onOpenNote(item.id)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left transition-colors hover:border-primary/30 hover:bg-muted/30"
                  >
                    <span className="min-w-0">
                      <span className="block font-medium text-foreground truncate">{noteDisplayTitle(item.chiefComplaint)}</span>
                      <span className="block truncate text-sm text-muted-foreground">
                        {item.externalReference
                          ? `Patient ref: ${item.externalReference}`
                          : item.patientName}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {new Date(item.updatedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {scribe && <NewConsultationDialog
        open={newConsultOpen}
        onOpenChange={setNewConsultOpen}
        onStarted={onStartNewConsultation}
      />}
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
      className="lift-control flex min-h-20 items-center gap-3 rounded-2xl border bg-card p-4 text-left shadow-card hover:border-primary/50"
    >
      <span className="icon-chip tone-sun size-10">
        {count ? <Icon className="h-5 w-5 text-primary" /> : <CheckCircle2 className="h-5 w-5 text-success" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-display text-2xl font-semibold tabular-nums">{count}</span>
        <span className="block text-sm text-muted-foreground">{label}</span>
      </span>
    </button>
  );
}
