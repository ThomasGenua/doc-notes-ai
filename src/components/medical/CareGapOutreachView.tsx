import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Send, Users, Filter, AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import {
  CARE_GAP_MEASURES,
  fetchCareGaps,
  fetchPortalReachablePatientIds,
  renderOutreachMessage,
  type CareGap,
  type CareGapMeasure,
} from "@/lib/careGaps";

/**
 * Bulk outreach to patients with an open care gap.
 *
 * Two things this screen used to do are gone. The cohort was a hardcoded list
 * of nine invented patients — "Linda Park, No mammo 2yr, Overdue 90d" — so a
 * clinician reviewing overdue cancer screening saw names that do not exist
 * while their real overdue patients were nowhere on the page. And "Send"
 * wrote a row to localStorage and reported "Outreach queued", contacting
 * nobody.
 *
 * The cohort is now computed from the chart, and Send writes real portal
 * messages. Patients without an active portal account are reported as not
 * contacted rather than counted, because a portal message to someone who
 * cannot sign in is a record nobody reads.
 */
export function CareGapOutreachView() {
  const { user } = useAuth();
  const userId = user?.id;

  const [measure, setMeasure] = useState<CareGapMeasure>("flu");
  const [gaps, setGaps] = useState<CareGap[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [subject, setSubject] = useState("A reminder about your preventive care");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState(
    "Hi {{patient.firstName}}, our records show you're due for {{measure}}. Please schedule a visit at your convenience."
  );

  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    const { gaps: found, error } = await fetchCareGaps(userId);
    setGaps(found);
    setLoadError(error ? error.message : null);
    setLoading(false);
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  const measureLabel = CARE_GAP_MEASURES.find((m) => m.id === measure)?.label ?? measure;
  const measureBasis = CARE_GAP_MEASURES.find((m) => m.id === measure)?.basis;
  const cohort = useMemo(() => gaps.filter((g) => g.measure === measure), [gaps, measure]);

  const toggleAll = () =>
    setSelected(selected.size === cohort.length ? new Set() : new Set(cohort.map((g) => g.patientId)));

  const send = async () => {
    if (!userId || selected.size === 0) return;

    const recipients = cohort.filter((g) => selected.has(g.patientId));

    // Checked before anything is written: a message going out reading "you're
    // due for {{measure}}" is worse than one not going out at all.
    const badTemplate = recipients
      .map((r) => renderOutreachMessage(message, {
        firstName: r.patientName.split(" ")[0],
        measure: measureLabel.toLowerCase(),
      }))
      .find((r) => r.unresolved.length > 0);
    if (badTemplate) {
      toast.error(`Message still contains ${badTemplate.unresolved.map((u) => `{{${u}}}`).join(", ")}`);
      return;
    }
    if (!subject.trim()) { toast.error("Subject required"); return; }

    setSending(true);
    const { reachable, error: reachError } = await fetchPortalReachablePatientIds(
      recipients.map((r) => r.patientId),
    );
    if (reachError) {
      setSending(false);
      toast.error("Could not check which patients have portal access — nothing was sent");
      return;
    }

    const deliverable = recipients.filter((r) => reachable.has(r.patientId));
    const unreachable = recipients.length - deliverable.length;

    if (deliverable.length === 0) {
      setSending(false);
      toast.error(
        `None of the ${recipients.length} selected patient${recipients.length === 1 ? " has" : "s have"} an active portal account. Nothing was sent.`,
      );
      return;
    }

    const { error } = await supabase.from("portal_messages").insert(
      deliverable.map((r) => ({
        physician_id: userId,
        patient_id: r.patientId,
        sender_type: "physician",
        subject: subject.trim(),
        content: renderOutreachMessage(message, {
          firstName: r.patientName.split(" ")[0],
          measure: measureLabel.toLowerCase(),
        }).text,
        category: "care_gap_outreach",
      })),
    );
    setSending(false);

    if (error) {
      toast.error(error.message || "Nothing was sent");
      return;
    }

    // Says what happened, including the part that did not. The old version
    // reported the selected count regardless.
    toast.success(
      unreachable > 0
        ? `Sent ${deliverable.length} portal message${deliverable.length === 1 ? "" : "s"}. ${unreachable} skipped — no active portal account.`
        : `Sent ${deliverable.length} portal message${deliverable.length === 1 ? "" : "s"}.`,
    );
    setSelected(new Set());
  };

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Users className="w-6 h-6 text-primary" />
          Care Gap Outreach
        </h1>
        <p className="text-muted-foreground text-sm">
          Patients from your panel with an open care gap. Reminders are delivered as portal messages.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Filter className="w-4 h-4" /> Identify cohort
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Select
            value={measure}
            onValueChange={(v) => { setMeasure(v as CareGapMeasure); setSelected(new Set()); }}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {CARE_GAP_MEASURES.map((m) => (
                <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {measureBasis && (
            <p className="text-xs text-muted-foreground">
              Cohort is every patient with {measureBasis}.
            </p>
          )}

          <div className="border rounded-md">
            <div className="flex items-center gap-3 p-3 border-b bg-muted/30">
              <Checkbox
                checked={cohort.length > 0 && selected.size === cohort.length}
                onCheckedChange={toggleAll}
                disabled={cohort.length === 0}
              />
              <span className="text-sm font-medium">
                {selected.size} of {cohort.length} selected
              </span>
            </div>

            {loading ? (
              <div className="p-6 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" /> Checking your panel…
              </div>
            ) : loadError ? (
              <div className="p-6 flex items-start gap-2 text-sm">
                <AlertTriangle className="w-4 h-4 text-destructive mt-0.5" />
                <div>
                  Could not read your panel, so no cohort was computed. This is not a statement that no
                  patient is overdue.
                  <Button variant="link" className="h-auto p-0 ml-1" onClick={() => void load()}>Retry</Button>
                </div>
              </div>
            ) : cohort.length === 0 ? (
              <div className="p-6 text-center text-muted-foreground text-sm">
                No patient in your panel has this gap.
              </div>
            ) : (
              cohort.map((g) => (
                <div key={g.id} className="flex items-center gap-3 p-3 border-b last:border-0">
                  <Checkbox
                    checked={selected.has(g.patientId)}
                    onCheckedChange={(c) => {
                      const next = new Set(selected);
                      if (c) next.add(g.patientId); else next.delete(g.patientId);
                      setSelected(next);
                    }}
                  />
                  <div className="flex-1">
                    <div className="font-medium text-sm">{g.patientName}</div>
                    <div className="text-xs text-muted-foreground">{g.description}</div>
                  </div>
                  <Badge variant={g.priority === "high" ? "destructive" : "outline"} className="capitalize">
                    {g.priority}
                  </Badge>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Compose outreach</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input
            placeholder="Subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
          <Textarea
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Message body (supports {{patient.firstName}}, {{measure}})"
          />
          <Button onClick={() => void send()} disabled={selected.size === 0 || sending} className="gap-2">
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {sending ? "Sending…" : `Send to ${selected.size} patient${selected.size === 1 ? "" : "s"}`}
          </Button>
          <p className="text-xs text-muted-foreground">
            Delivered as a portal message. Patients without an active portal account are skipped and
            reported — SMS and mail are not connected.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
