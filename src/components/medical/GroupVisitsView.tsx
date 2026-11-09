import { useUiTranslation } from "@/hooks/useUiTranslation";
import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useCountry } from "@/hooks/useCountry";
import { defaultBillingCode, billingCodeHint } from "@/lib/provinces";
import { useOwnBillingCode } from "@/hooks/useOwnBillingCode";
import { useDemoMode, DEMO_USER } from "@/hooks/useDemoMode";
import { useToast } from "@/hooks/use-toast";
import { Users, Plus, Loader2, UserPlus, CheckCircle2, Trash2 } from "lucide-react";
import { format } from "date-fns";

interface GroupVisitRow {
  id: string;
  title: string;
  topic: string | null;
  session_date: string;
  duration_minutes: number;
  location: string | null;
  status: string;
  shared_note: string | null;
  billed_code: string | null;
  created_at: string;
  updated_at: string;
}

interface AttendeeRow {
  id: string;
  group_visit_id: string;
  patient_id: string;
  attended: boolean;
  billed: boolean;
  billed_code: string | null;
  notes: string | null;
  patient_name?: string;
}

export function GroupVisitsView() {
  const ui = useUiTranslation();
  const statusLabel = (status: string) =>
    status === "scheduled" ? ui("Scheduled") : status === "completed" ? ui("Completed") : status === "cancelled" ? ui("Cancelled") : status;
  const { user } = useAuth();
  const { country } = useCountry();
  const regionProvince = typeof user?.user_metadata?.province === "string" ? user.user_metadata.province : "ON";
  const regionDefaultCode = defaultBillingCode("group_visit", country, regionProvince);
  const regionCodeHint = billingCodeHint("group_visit", country, regionProvince);
  const { isDemoMode } = useDemoMode();
  const effectiveUser = isDemoMode ? DEMO_USER : user;
  // The doctor's own marked fee schedule code wins over the provincial default.
  const ownCode = useOwnBillingCode("group_visit", user?.id, isDemoMode);
  const codeHint = ownCode ? ui("Suggested from your fee schedule: {code}.", { code: ownCode }) : regionCodeHint;
  const { toast } = useToast();
  const [visits, setVisits] = useState<GroupVisitRow[]>([]);
  const [attendees, setAttendees] = useState<AttendeeRow[]>([]);
  const [patients, setPatients] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addingPatient, setAddingPatient] = useState("");
  const [defaultBillCode, setDefaultBillCode] = useState(regionDefaultCode);
  useEffect(() => { if (ownCode) setDefaultBillCode((c) => (c === regionDefaultCode ? ownCode : c)); }, [ownCode, regionDefaultCode]);
  const [newVisit, setNewVisit] = useState({
    title: "",
    topic: "",
    date: "",
    time: "10:00",
    duration: "60",
    location: "",
  });

  // useCallback rather than a bare function: the effect below closes over
  // whichever fetchData existed on the first render, so a later one — after a
  // user change — would never be the one that runs. Depending on the callback
  // is the shape the rest of this codebase uses (see reloadTemplates in
  // VoiceNoteGenerator) and is what silences the exhaustive-deps warning
  // honestly, rather than by widening the dependency array by hand.
  const fetchData = useCallback(async () => {
    if (!effectiveUser) return;
    setLoading(true);
    const { data } = await supabase
      .from("group_visits")
      .select("*")
      .eq("physician_id", effectiveUser.id)
      .order("session_date", { ascending: false });
    setVisits(data || []);

    const { data: ptList } = await supabase
      .from("patients")
      .select("id, first_name, last_name")
      .eq("physician_id", effectiveUser.id)
      .is("archived_at", null)
      .order("last_name");
    setPatients((ptList || []).map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name}` })));
    setLoading(false);
  }, [effectiveUser]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const loadAttendees = useCallback(async () => {
    if (!selected) return;
    const { data, error } = await supabase
      .from("group_visit_attendees")
      .select("*, patients(first_name, last_name)")
      .eq("group_visit_id", selected);
    if (error) {
      toast({ title: ui("Could not load the roster"), description: error.message, variant: "destructive" });
      setAttendees([]);
      return;
    }
    setAttendees(
      (data || []).map((a) => ({
        ...a,
        patient_name: a.patient_name || (a.patients ? `${a.patients.first_name} ${a.patients.last_name}` : undefined),
      })),
    );
  }, [selected, toast, ui]);

  useEffect(() => {
    void loadAttendees();
  }, [loadAttendees]);

  async function createVisit() {
    if (!effectiveUser || !newVisit.title || !newVisit.date) return;
    setSaving(true);
    const sessionDate = new Date(`${newVisit.date}T${newVisit.time || "10:00"}`);
    const { error } = await supabase.from("group_visits").insert({
      physician_id: effectiveUser.id,
      title: newVisit.title,
      topic: newVisit.topic || null,
      session_date: sessionDate.toISOString(),
      duration_minutes: parseInt(newVisit.duration, 10) || 60,
      location: newVisit.location || null,
      status: "scheduled",
    });
    setSaving(false);
    if (error) {
      toast({ title: ui("Could not create group visit"), description: error.message, variant: "destructive" });
      return;
    }
    setDialogOpen(false);
    setNewVisit({ title: "", topic: "", date: "", time: "10:00", duration: "60", location: "" });
    toast({ title: ui("Group visit created"), description: ui("Add patients to the roster next.") });
    fetchData();
  }

  async function updateVisit(id: string, patch: Partial<GroupVisitRow>) {
    const prev = visits;
    setVisits((vs) => vs.map((v) => (v.id === id ? { ...v, ...patch } : v)));
    const { error } = await supabase.from("group_visits").update(patch).eq("id", id);
    if (error) {
      setVisits(prev);
      toast({ title: ui("Could not save session"), description: error.message, variant: "destructive" });
    }
  }

  async function addAttendee() {
    if (!selected || !addingPatient) return;
    const already = attendees.some((a) => a.patient_id === addingPatient);
    if (already) {
      toast({ title: ui("That patient is already on the roster") });
      return;
    }
    const { error } = await supabase.from("group_visit_attendees").insert({
      group_visit_id: selected,
      patient_id: addingPatient,
    });
    if (error) {
      toast({ title: ui("Could not add patient"), description: error.message, variant: "destructive" });
      return;
    }
    setAddingPatient("");
    loadAttendees();
  }

  async function updateAttendee(id: string, patch: Partial<AttendeeRow>) {
    const prev = attendees;
    setAttendees((as) => as.map((a) => (a.id === id ? { ...a, ...patch } : a)));
    const { error } = await supabase.from("group_visit_attendees").update(patch).eq("id", id);
    if (error) {
      setAttendees(prev);
      toast({ title: ui("Could not update roster"), description: error.message, variant: "destructive" });
    }
  }

  async function removeAttendee(id: string) {
    setAttendees((as) => as.filter((a) => a.id !== id));
    const { error } = await supabase.from("group_visit_attendees").delete().eq("id", id);
    if (error) {
      toast({ title: ui("Could not remove patient"), description: error.message, variant: "destructive" });
      loadAttendees();
    }
  }

  async function completeSession(visit: GroupVisitRow) {
    await updateVisit(visit.id, { status: "completed" });
    toast({ title: ui("Session marked complete") });
    loadAttendees();
  }

  const selectedVisit = visits.find((v) => v.id === selected) || null;
  const upcoming = visits.filter((v) => v.status === "scheduled");
  const past = visits.filter((v) => v.status !== "scheduled");

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="border-b bg-card px-4 py-3 md:px-6 md:py-4">
        <div className="flex flex-wrap items-center gap-3">
          <Users className="w-5 h-5 text-primary shrink-0" />
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-semibold">{ui("Group Visits")}</h1>
            <p className="text-xs text-muted-foreground">
              {ui("Shared medical appointments with a roster, shared note and per-attendee billing")}
            </p>
          </div>
          <Button className="min-h-11" onClick={() => setDialogOpen(true)}>
            <Plus className="w-4 h-4 mr-2" />
            {ui("New Session")}
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <section className="space-y-6">
              <div>
                <h2 className="text-sm font-medium mb-3 text-muted-foreground">
                  {ui("Scheduled ({count})", { count: upcoming.length })}
                </h2>
                {upcoming.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{ui("No sessions scheduled.")}</p>
                ) : (
                  <div className="space-y-3">
                    {upcoming.map((v) => (
                      <Card
                        key={v.id}
                        className={`cursor-pointer transition-colors ${selected === v.id ? "border-primary" : "hover:border-primary/40"}`}
                        onClick={() => setSelected(v.id)}
                      >
                        <CardHeader className="pb-2">
                          <CardTitle className="text-base flex flex-wrap items-center gap-2">
                            <span className="truncate">{v.title}</span>
                            <Badge className="ml-auto">{ui("Scheduled")}</Badge>
                          </CardTitle>
                          <p className="text-xs text-muted-foreground">
                            {format(new Date(v.session_date), "EEE, MMM d, yyyy 'at' h:mm a")} · {ui("{count} min", { count: v.duration_minutes })}
                            {v.location ? ` · ${v.location}` : ""}
                          </p>
                        </CardHeader>
                        {v.topic && (
                          <CardContent className="pt-0">
                            <p className="text-sm text-muted-foreground line-clamp-2">{v.topic}</p>
                          </CardContent>
                        )}
                      </Card>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h2 className="text-sm font-medium mb-3 text-muted-foreground">{ui("Past ({count})", { count: past.length })}</h2>
                {past.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{ui("No past sessions.")}</p>
                ) : (
                  <div className="space-y-2">
                    {past.map((v) => (
                      <div
                        key={v.id}
                        className="flex flex-wrap items-center gap-2 p-3 rounded-lg bg-muted/50 cursor-pointer hover:bg-muted"
                        onClick={() => setSelected(v.id)}
                      >
                        <span className="text-sm font-medium truncate">{v.title}</span>
                        <Badge variant="outline" className="capitalize">{statusLabel(v.status)}</Badge>
                        <span className="text-xs text-muted-foreground ml-auto">
                          {format(new Date(v.session_date), "MMM d, yyyy")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="min-w-0">
              {!selectedVisit ? (
                <div className="text-center py-12 text-muted-foreground">
                  <Users className="w-8 h-8 mx-auto mb-2 opacity-50" />
                  <p className="text-sm">{ui("Select a session to manage its roster.")}</p>
                </div>
              ) : (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base flex flex-wrap items-center gap-2">
                      {selectedVisit.title}
                      <Badge className="ml-auto capitalize" variant={selectedVisit.status === "completed" ? "outline" : "default"}>
                        {statusLabel(selectedVisit.status)}
                      </Badge>
                    </CardTitle>
                    <p className="text-xs text-muted-foreground">
                      {format(new Date(selectedVisit.session_date), "MMM d, yyyy 'at' h:mm a")} · {ui("{count} on roster", { count: attendees.length })}
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {/* Shared group note */}
                    <div className="space-y-2">
                      <Label htmlFor="shared-note">{ui("Shared session note")}</Label>
                      <Textarea
                        id="shared-note"
                        placeholder={ui("Topics covered, questions from the group, handouts given…")}
                        value={selectedVisit.shared_note || ""}
                        onChange={(e) =>
                          setVisits((vs) =>
                            vs.map((v) => (v.id === selectedVisit.id ? { ...v, shared_note: e.target.value } : v)),
                          )
                        }
                        onBlur={(e) => updateVisit(selectedVisit.id, { shared_note: e.target.value })}
                        className="min-h-24"
                      />
                    </div>

                    {/* Roster */}
                    <div className="space-y-2">
                      <Label>{ui("Roster & attendance")}</Label>
                      {attendees.length === 0 ? (
                        <p className="text-sm text-muted-foreground">{ui("No patients added yet.")}</p>
                      ) : (
                        <div className="space-y-2">
                          {attendees.map((a) => (
                            <div key={a.id} className="flex flex-wrap items-center gap-2 p-2 rounded-lg bg-muted/50">
                              <Checkbox
                                checked={a.attended}
                                onCheckedChange={(v) => updateAttendee(a.id, { attended: !!v })}
                              />
                              <span className={`text-sm truncate ${a.attended ? "" : "text-muted-foreground"}`}>
                                {a.patient_name || ui("Unknown")}
                              </span>
                              <div className="flex items-center gap-1 ml-auto">
                                <Input
                                  value={a.billed_code || defaultBillCode}
                                  onChange={(e) => updateAttendee(a.id, { billed_code: e.target.value })}
                                  className="w-20 h-9 text-xs"
                                  placeholder={ui("Fee code")}
                                  title={codeHint}
                                  aria-label={ui("Billing code for {name}", { name: a.patient_name || ui("patient") })}
                                />
                                <label className="flex items-center gap-1 text-xs cursor-pointer px-1">
                                  <Checkbox
                                    checked={a.billed}
                                    onCheckedChange={(v) => updateAttendee(a.id, { billed: !!v })}
                                  />
                                  {ui("Billed")}
                                </label>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-9 w-9 text-muted-foreground hover:text-destructive"
                                  onClick={() => removeAttendee(a.id)}
                                  aria-label={ui("Remove {name} from roster", { name: a.patient_name || ui("patient") })}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Add patient */}
                    <div className="flex flex-col sm:flex-row gap-2">
                      <select
                        value={addingPatient}
                        onChange={(e) => setAddingPatient(e.target.value)}
                        className="flex-1 min-h-11 rounded-md border border-input bg-background px-3 text-sm"
                        aria-label={ui("Add patient to roster")}
                      >
                        <option value="">{ui("Add a patient…")}</option>
                        {patients
                          .filter((p) => !attendees.some((a) => a.patient_id === p.id))
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                      </select>
                      <Button variant="outline" className="min-h-11" disabled={!addingPatient} onClick={addAttendee}>
                        <UserPlus className="w-4 h-4 mr-2" />
                        {ui("Add")}
                      </Button>
                    </div>

                    {selectedVisit.status !== "completed" && (
                      <div className="flex justify-end">
                        <Button className="min-h-11" onClick={() => completeSession(selectedVisit)}>
                          <CheckCircle2 className="w-4 h-4 mr-1" />
                          {ui("Complete Session")}
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}
            </section>
          </div>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ui("New group visit session")}</DialogTitle>
            <DialogDescription>{ui("Schedule the session now and build the roster from it.")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="gv-title">{ui("Session title")}</Label>
              <Input
                id="gv-title"
                placeholder={ui("e.g. Diabetes Group Visit — Session 3")}
                className="min-h-11"
                value={newVisit.title}
                onChange={(e) => setNewVisit((s) => ({ ...s, title: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="gv-topic">{ui("Topic / curriculum")}</Label>
              <Textarea
                id="gv-topic"
                placeholder={ui("What the session will cover")}
                className="min-h-16"
                value={newVisit.topic}
                onChange={(e) => setNewVisit((s) => ({ ...s, topic: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="space-y-2">
                <Label htmlFor="gv-date">{ui("Date")}</Label>
                <Input
                  id="gv-date"
                  type="date"
                  className="min-h-11"
                  value={newVisit.date}
                  onChange={(e) => setNewVisit((s) => ({ ...s, date: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="gv-time">{ui("Time")}</Label>
                <Input
                  id="gv-time"
                  type="time"
                  className="min-h-11"
                  value={newVisit.time}
                  onChange={(e) => setNewVisit((s) => ({ ...s, time: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="gv-duration">{ui("Minutes")}</Label>
                <Input
                  id="gv-duration"
                  type="number"
                  min={15}
                  className="min-h-11"
                  value={newVisit.duration}
                  onChange={(e) => setNewVisit((s) => ({ ...s, duration: e.target.value }))}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="gv-location">{ui("Location (optional)")}</Label>
              <Input
                id="gv-location"
                placeholder={ui("Room or video link")}
                className="min-h-11"
                value={newVisit.location}
                onChange={(e) => setNewVisit((s) => ({ ...s, location: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" className="min-h-11" onClick={() => setDialogOpen(false)}>
              {ui("Cancel")}
            </Button>
            <Button className="min-h-11" disabled={!newVisit.title || !newVisit.date || saving} onClick={createVisit}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {ui("Create Session")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
