import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronRight, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { clinicDayRange, clinicToday, formatClinicTime } from "@/lib/clinicTime";
import {
  buildCloseout,
  countByStage,
  STAGE_ACTIONS,
  STAGE_LABELS,
  type CloseoutAppointment,
  type CloseoutHandoff,
  type CloseoutItem,
  type CloseoutNote,
  type CloseoutStage,
} from "@/lib/dayCloseout";

/**
 * The end-of-day queue: everything from today that is not finished.
 *
 * A solo clinician has no one else to notice that a visit was never
 * documented, that a draft is still a draft, or that a signed note never
 * reached the EMR. Each of those is invisible on the screen where it happened.
 *
 * WHY AN ERROR HERE IS NOT ALLOWED TO LOOK LIKE AN EMPTY LIST
 *
 * "Nothing outstanding" is the answer a clinician acts on by going home. If a
 * query fails and the screen falls through to its empty state, this feature is
 * worse than not having it: it actively certifies a day that was never
 * checked. Every fetch is checked separately and any failure replaces the
 * whole result with a named error, never with a clean day.
 */

/**
 * How far back to look for outstanding notes.
 *
 * Appointments are today's — an undocumented visit from last week is not what
 * this screen is for. Notes are not: an unsigned draft does not stop being
 * unfinished because the day ended, and the pilot's whole risk is that it
 * quietly never gets signed. Bounded so the query stays a day's work rather
 * than the whole chart.
 */
const NOTE_LOOKBACK_DAYS = 30;

const STAGE_ORDER: CloseoutStage[] = ["not-documented", "not-signed", "not-in-emr"];

interface DayCloseoutViewProps {
  onOpenNote: (noteId: string) => void;
  onStartEncounter: (appointmentId: string, patientId: string | null) => void;
}

export function DayCloseoutView({ onOpenNote, onStartEncounter }: DayCloseoutViewProps) {
  const { user } = useAuth();
  const [items, setItems] = useState<CloseoutItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const day = useMemo(() => clinicToday(), []);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);

    const { start, end } = clinicDayRange(day);
    const lookback = new Date(start.getTime() - NOTE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);

    const appointments = await supabase
      .from("appointments")
      .select("id, patient_id, patient_name, scheduled_at, status")
      .eq("physician_id", user.id)
      .gte("scheduled_at", start.toISOString())
      .lt("scheduled_at", end.toISOString())
      .order("scheduled_at");

    if (appointments.error) {
      setItems(null);
      setError("Today's schedule could not be read, so this list is incomplete.");
      setLoading(false);
      return;
    }

    const notes = await supabase
      .from("patient_notes")
      .select("id, patient_id, patient_name, appointment_id, status, created_at")
      .eq("physician_id", user.id)
      .gte("created_at", lookback.toISOString())
      .lt("created_at", end.toISOString())
      .order("created_at");

    if (notes.error) {
      setItems(null);
      setError("Recent notes could not be read, so this list is incomplete.");
      setLoading(false);
      return;
    }

    const noteRows = (notes.data ?? []) as unknown as CloseoutNote[];
    let handoffRows: CloseoutHandoff[] = [];

    // Skipping the query when there is nothing to ask about is not an
    // optimisation: an empty `in` list is a query with no answer, and the
    // result would be indistinguishable from "no handoff confirmed".
    if (noteRows.length > 0) {
      const handoffs = await supabase
        .from("emr_handoffs")
        .select("note_id, status")
        .eq("physician_id", user.id)
        .in(
          "note_id",
          noteRows.map((n) => n.id),
        );

      if (handoffs.error) {
        setItems(null);
        setError("The EMR handoff ledger could not be read, so this list is incomplete.");
        setLoading(false);
        return;
      }
      handoffRows = (handoffs.data ?? []) as CloseoutHandoff[];
    }

    setItems(
      buildCloseout({
        appointments: (appointments.data ?? []) as CloseoutAppointment[],
        notes: noteRows,
        handoffs: handoffRows,
        day,
      }),
    );
    setLoading(false);
  }, [day, user]);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = items ? countByStage(items) : null;

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="p-4 md:p-6 border-b border-border flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">End of day</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Unfinished work for {formatClinicTime(day, "EEEE, MMMM d")}, and anything still
            open from the {NOTE_LOOKBACK_DAYS} days before it.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className="w-4 h-4 mr-2" />
          Refresh
        </Button>
      </div>

      <div className="p-4 md:p-6 space-y-4">
        {loading && <p className="text-sm text-muted-foreground">Checking the day…</p>}

        {!loading && error && (
          <Card className="border-destructive/40">
            <CardHeader className="flex flex-row items-center gap-2 space-y-0">
              <AlertTriangle className="w-5 h-5 text-destructive" />
              <CardTitle className="text-base">The day could not be checked</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">{error}</p>
              <p className="text-sm text-muted-foreground">
                Nothing here has been ruled out. Do not treat this as a clear day.
              </p>
              <Button variant="outline" size="sm" onClick={() => void load()}>
                Try again
              </Button>
            </CardContent>
          </Card>
        )}

        {!loading && !error && items && items.length === 0 && (
          <Card>
            <CardContent className="flex items-center gap-3 py-6">
              <CheckCircle2 className="w-5 h-5 text-success" />
              <div>
                <p className="text-sm font-medium text-foreground">Nothing outstanding</p>
                <p className="text-sm text-muted-foreground">
                  Every visit today has a note, every note is signed, and every signed note
                  is confirmed in the EMR.
                </p>
              </div>
            </CardContent>
          </Card>
        )}

        {!loading && !error && items && items.length > 0 && (
          <>
            <div className="flex flex-wrap gap-2">
              {STAGE_ORDER.map((stage) => (
                <Badge key={stage} variant="outline" className="text-sm font-normal">
                  {STAGE_LABELS[stage]}: {counts?.[stage] ?? 0}
                </Badge>
              ))}
            </div>

            {STAGE_ORDER.filter((stage) => (counts?.[stage] ?? 0) > 0).map((stage) => (
              <Card key={stage}>
                <CardHeader>
                  <CardTitle className="text-base">{STAGE_LABELS[stage]}</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  <ul className="divide-y divide-border">
                    {items
                      .filter((item) => item.stage === stage)
                      .map((item) => (
                        <li key={item.key}>
                          <button
                            type="button"
                            className="w-full flex items-center justify-between gap-3 px-6 py-3 text-left hover:bg-muted/50"
                            onClick={() =>
                              item.noteId
                                ? onOpenNote(item.noteId)
                                : onStartEncounter(item.appointmentId as string, item.patientId)
                            }
                          >
                            <span className="min-w-0">
                              <span className="block text-sm font-medium text-foreground truncate">
                                {item.patientName}
                              </span>
                              <span className="block text-xs text-muted-foreground">
                                {formatClinicTime(item.at, "MMM d, h:mm a")}
                                {item.carriedOver && " · carried over"}
                              </span>
                            </span>
                            <span className="flex items-center gap-2 shrink-0">
                              {item.carriedOver && (
                                <Badge variant="outline" className="text-xs">
                                  Carried over
                                </Badge>
                              )}
                              <span className="text-sm text-muted-foreground">
                                {STAGE_ACTIONS[stage]}
                              </span>
                              <ChevronRight className="w-4 h-4 text-muted-foreground" />
                            </span>
                          </button>
                        </li>
                      ))}
                  </ul>
                </CardContent>
              </Card>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
