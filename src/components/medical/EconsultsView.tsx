import { useUiTranslation } from "@/hooks/useUiTranslation";
import { useCallback, useEffect, useState } from "react";
import { canReplyToEconsult } from "@/lib/econsultStatus";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { MessagesSquare, Plus, Loader2, Send, XCircle, DollarSign } from "lucide-react";
import { format } from "date-fns";

interface ConsultRow {
  id: string;
  patient_id: string;
  patient_name?: string;
  clinical_question: string;
  specialty: string;
  urgency: string;
  status: string;
  specialist_name: string | null;
  clinical_summary: string | null;
  billed_code: string | null;
  billed_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  econsult_id: string;
  author_role: string;
  author_name: string | null;
  body: string;
  created_at: string;
}

const SPECIALTIES = [
  "Cardiology", "Dermatology", "Endocrinology", "Gastroenterology", "Infectious Disease",
  "Nephrology", "Neurology", "Obstetrics & Gynecology", "Oncology", "Ophthalmology",
  "Orthopedics", "Psychiatry", "Pulmonology", "Rheumatology", "Urology",
];

export function EconsultsView() {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { country } = useCountry();
  const regionProvince = typeof user?.user_metadata?.province === "string" ? user.user_metadata.province : "ON";
  const regionDefaultCode = defaultBillingCode("econsult", country, regionProvince);
  const regionCodeHint = billingCodeHint("econsult", country, regionProvince);
  const { isDemoMode } = useDemoMode();
  const effectiveUser = isDemoMode ? DEMO_USER : user;
  // The doctor's own marked fee schedule code wins over the provincial default.
  const ownCode = useOwnBillingCode("econsult", user?.id, isDemoMode);
  const codeHint = ownCode ? ui("Suggested from your fee schedule: {code}.", { code: ownCode }) : regionCodeHint;
  const { toast } = useToast();
  const [rows, setRows] = useState<ConsultRow[]>([]);
  const [patients, setPatients] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [reply, setReply] = useState("");
  const [posting, setPosting] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [billCodeFor, setBillCodeFor] = useState<string | null>(null);
  const [billCode, setBillCode] = useState(regionDefaultCode);
  useEffect(() => { if (ownCode) setBillCode((c) => (c === regionDefaultCode ? ownCode : c)); }, [ownCode, regionDefaultCode]);
  const [newConsult, setNewConsult] = useState({
    patientId: "",
    specialty: "",
    urgency: "routine",
    question: "",
    summary: "",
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
      .from("econsults")
      .select("*, patients(first_name, last_name)")
      .eq("physician_id", effectiveUser.id)
      .order("updated_at", { ascending: false });
    setRows(
      (data || []).map((r) => ({
        ...r,
        patient_name: r.patient_name || (r.patients ? `${r.patients.first_name} ${r.patients.last_name}` : undefined),
      })),
    );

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

  async function openThread(id: string) {
    setSelected(id);
    const { data, error } = await supabase
      .from("econsult_messages")
      .select("*")
      .eq("econsult_id", id)
      .order("created_at", { ascending: true });
    if (error) {
      toast({ title: ui("Could not load the conversation"), description: error.message, variant: "destructive" });
      setMessages([]);
      return;
    }
    setMessages(data || []);
  }

  async function createConsult() {
    if (!effectiveUser || !newConsult.patientId || !newConsult.question || !newConsult.specialty) return;
    setSaving(true);
    const { data, error } = await supabase
      .from("econsults")
      .insert({
        physician_id: effectiveUser.id,
        patient_id: newConsult.patientId,
        clinical_question: newConsult.question,
        clinical_summary: newConsult.summary || null,
        specialty: newConsult.specialty,
        urgency: newConsult.urgency,
        status: "awaiting_specialist",
      })
      .select("id")
      .single();
    setSaving(false);
    if (error || !data) {
      toast({ title: ui("Could not create e-consult"), description: error?.message, variant: "destructive" });
      return;
    }
    // The opening question is the first message in the thread, so the
    // specialist (or whoever reads the transcript) sees the ask in context.
    //
    // Checked, because the consult row already exists by this point: a failure
    // here leaves a consult whose thread does not contain the question that
    // prompted it, and reporting "E-consult created" regardless is how a
    // clinician comes to believe a specialist has been asked something nobody
    // can read. Same shape as the status update below.
    const { error: openingError } = await supabase.from("econsult_messages").insert({
      econsult_id: data.id,
      author_role: "requesting",
      author_name: "Requesting clinician",
      body: newConsult.question,
    });
    setDialogOpen(false);
    setNewConsult({ patientId: "", specialty: "", urgency: "routine", question: "", summary: "" });
    if (openingError) {
      toast({
        title: ui("E-consult created, but the question was not saved to the thread"),
        description: ui("{error} — post it as a reply so the specialist can see it.", { error: openingError.message }),
        variant: "destructive",
      });
    } else {
      toast({ title: ui("E-consult created"), description: ui("Status set to awaiting specialist.") });
    }
    fetchData();
    openThread(data.id);
  }

  async function postReply(role: "requesting" | "specialist") {
    if (!selected || !reply.trim()) return;
    // A reply flips status back to awaiting/answered, which would silently
    // reopen a consult that has already been closed and billed.
    const current = rows.find((r) => r.id === selected);
    if (current && !canReplyToEconsult(current.status)) return;
    setPosting(true);
    const { error } = await supabase.from("econsult_messages").insert({
      econsult_id: selected,
      author_role: role,
      author_name: role === "specialist" ? "Specialist" : "Requesting clinician",
      body: reply.trim(),
    });
    if (error) {
      setPosting(false);
      toast({ title: ui("Could not post reply"), description: error.message, variant: "destructive" });
      return;
    }
    const nextStatus = role === "specialist" ? "answered" : "awaiting_specialist";
    const { error: updError } = await supabase
      .from("econsults")
      .update({ status: nextStatus })
      .eq("id", selected);
    setPosting(false);
    if (updError) {
      toast({
        title: ui("Reply saved, but the status did not update"),
        description: updError.message,
        variant: "destructive",
      });
    }
    setReply("");
    openThread(selected);
    fetchData();
  }

  async function closeConsult(row: ConsultRow, code: string) {
    const { error } = await supabase
      .from("econsults")
      .update({ status: "closed", closed_at: new Date().toISOString(), billed_code: code, billed_at: new Date().toISOString() })
      .eq("id", row.id);
    if (error) {
      toast({ title: ui("Could not close e-consult"), description: error.message, variant: "destructive" });
      return;
    }
    setBillCodeFor(null);
    toast({ title: ui("E-consult closed"), description: ui("Billed under {code}.", { code }) });
    fetchData();
  }

  async function cancelConsult(row: ConsultRow) {
    const { error } = await supabase
      .from("econsults")
      .update({ status: "cancelled" })
      .eq("id", row.id);
    if (error) {
      toast({ title: ui("Could not cancel e-consult"), description: error.message, variant: "destructive" });
      return;
    }
    fetchData();
  }

  const open = rows.filter((r) => !["closed", "cancelled"].includes(r.status));
  const closed = rows.filter((r) => ["closed", "cancelled"].includes(r.status));
  const selectedRow = rows.find((r) => r.id === selected);

  const urgencyColor = (u: string) =>
    u === "urgent" ? "bg-destructive text-destructive-foreground" : "bg-muted text-muted-foreground";

  const specialtyLabel = (specialty: string) => {
    switch (specialty) {
      case "Cardiology": return ui("Cardiology");
      case "Dermatology": return ui("Dermatology");
      case "Endocrinology": return ui("Endocrinology");
      case "Gastroenterology": return ui("Gastroenterology");
      case "Infectious Disease": return ui("Infectious Disease");
      case "Nephrology": return ui("Nephrology");
      case "Neurology": return ui("Neurology");
      case "Obstetrics & Gynecology": return ui("Obstetrics & Gynecology");
      case "Oncology": return ui("Oncology");
      case "Ophthalmology": return ui("Ophthalmology");
      case "Orthopedics": return ui("Orthopedics");
      case "Psychiatry": return ui("Psychiatry");
      case "Pulmonology": return ui("Pulmonology");
      case "Rheumatology": return ui("Rheumatology");
      case "Urology": return ui("Urology");
      default: return specialty;
    }
  };

  const statusBadge = (s: string) => {
    if (s === "answered") return <Badge className="bg-info/15 text-info border-info/30">{ui("Answered")}</Badge>;
    if (s === "awaiting_specialist") return <Badge className="bg-warning/15 text-warning border-warning/30">{ui("Awaiting specialist")}</Badge>;
    if (s === "closed") return <Badge variant="outline">{ui("Closed")}</Badge>;
    if (s === "cancelled") return <Badge variant="outline">{ui("Cancelled")}</Badge>;
    return <Badge variant="outline">{s.replace("_", " ")}</Badge>;
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="border-b bg-card px-4 py-3 md:px-6 md:py-4">
        <div className="flex flex-wrap items-center gap-3">
          <MessagesSquare className="w-5 h-5 text-primary shrink-0" />
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-semibold">{ui("E-Consults & Second Opinions")}</h1>
            <p className="text-xs text-muted-foreground">
              {ui("Ask a specialist without referring the patient out — thread, answer, close, bill")}
            </p>
          </div>
          <Button className="min-h-11" onClick={() => setDialogOpen(true)}>
            <Plus className="w-4 h-4 mr-2" />
            {ui("New E-Consult")}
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
            <section className="space-y-6 min-w-0">
              <div>
                <h2 className="text-sm font-medium mb-3 text-muted-foreground">{ui("Open ({count})", { count: open.length })}</h2>
                {open.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{ui("No open e-consults.")}</p>
                ) : (
                  <div className="space-y-3">
                    {open.map((r) => (
                      <Card
                        key={r.id}
                        className={`cursor-pointer transition-colors ${selected === r.id ? "border-primary" : "hover:border-primary/40"}`}
                        onClick={() => openThread(r.id)}
                      >
                        <CardHeader className="pb-2">
                          <CardTitle className="text-base flex flex-wrap items-center gap-2">
                            <span className="truncate">{r.patient_name || ui("Unknown patient")}</span>
                            <Badge variant="outline">{specialtyLabel(r.specialty)}</Badge>
                            <span className={`text-xs px-2 py-0.5 rounded-full capitalize ${urgencyColor(r.urgency)}`}>
                              {ui(r.urgency === "urgent" ? "Urgent" : "Routine")}
                            </span>
                            <span className="ml-auto">{statusBadge(r.status)}</span>
                          </CardTitle>
                          <p className="text-xs text-muted-foreground">
                            {ui("Opened {date}", { date: format(new Date(r.created_at), "MMM d, yyyy") })}
                            {r.specialist_name ? ` · ${r.specialist_name}` : ""}
                          </p>
                        </CardHeader>
                        <CardContent>
                          <p className="text-sm line-clamp-2">{r.clinical_question}</p>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h2 className="text-sm font-medium mb-3 text-muted-foreground">{ui("Closed ({count})", { count: closed.length })}</h2>
                {closed.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{ui("Nothing closed yet.")}</p>
                ) : (
                  <div className="space-y-2">
                    {closed.map((r) => (
                      <button
                        type="button"
                        key={r.id}
                        onClick={() => openThread(r.id)}
                        className={`w-full text-left flex flex-wrap items-center gap-2 p-3 min-h-11 rounded-lg bg-muted/50 border transition-colors ${selected === r.id ? "border-primary" : "border-transparent hover:border-primary/40"}`}
                      >
                        <span className="text-sm font-medium truncate">{r.patient_name || ui("Unknown patient")}</span>
                        <Badge variant="outline">{specialtyLabel(r.specialty)}</Badge>
                        {r.billed_code && (
                          <span className="text-xs text-muted-foreground flex items-center gap-1">
                            <DollarSign className="w-3 h-3" />
                            {r.billed_code}
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground ml-auto">{statusBadge(r.status)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="min-w-0">
              {!selectedRow ? (
                <div className="text-center py-12 text-muted-foreground">
                  <MessagesSquare className="w-8 h-8 mx-auto mb-2 opacity-50" />
                  <p className="text-sm">{ui("Select an e-consult to view its thread.")}</p>
                </div>
              ) : (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base flex flex-wrap items-center gap-2">
                      {selectedRow.patient_name || ui("Unknown patient")}
                      <Badge variant="outline">{specialtyLabel(selectedRow.specialty)}</Badge>
                      <span className="ml-auto">{statusBadge(selectedRow.status)}</span>
                    </CardTitle>
                    {selectedRow.clinical_summary && (
                      <p className="text-xs text-muted-foreground line-clamp-3">{selectedRow.clinical_summary}</p>
                    )}
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-3 max-h-96 overflow-auto">
                      {messages.map((m) => (
                        <div
                          key={m.id}
                          className={`p-3 rounded-lg text-sm ${
                            m.author_role === "specialist"
                              ? "bg-primary/10 border border-primary/20"
                              : "bg-muted/60"
                          }`}
                        >
                          <p className="text-xs font-medium mb-1 text-muted-foreground">
                            {m.author_name && m.author_name !== "Specialist" && m.author_name !== "Requesting clinician" ? m.author_name : ui(m.author_role === "specialist" ? "Specialist" : "Requesting clinician")} · {format(new Date(m.created_at), "MMM d, h:mm a")}
                          </p>
                          <p className="whitespace-pre-wrap">{m.body}</p>
                        </div>
                      ))}
                      {messages.length === 0 && (
                        <p className="text-sm text-muted-foreground">{ui("No messages yet.")}</p>
                      )}
                    </div>

                    {!canReplyToEconsult(selectedRow.status) ? (
                      <p className="text-sm text-muted-foreground border-t pt-3">
                        {ui(selectedRow.status === "closed" ? "This e-consult is closed. Start a new e-consult to ask a follow-up question." : "This e-consult is cancelled. Start a new e-consult to ask a follow-up question.")}
                      </p>
                    ) : (
                    <>
                    <Textarea
                      placeholder={ui("Write a reply… use “Record specialist answer” to paste the specialist's response.")}
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      className="min-h-20"
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        className="min-h-11"
                        disabled={!reply.trim() || posting}
                        onClick={() => postReply("requesting")}
                      >
                        {posting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}
                        {ui("Send")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="min-h-11"
                        disabled={!reply.trim() || posting}
                        onClick={() => postReply("specialist")}
                      >
                        {ui("Record specialist answer")}
                      </Button>
                      {selectedRow.status !== "closed" && selectedRow.status !== "cancelled" && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="min-h-11 ml-auto"
                            onClick={() => setBillCodeFor(selectedRow.id)}
                          >
                            {ui("Close & Bill")}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="min-h-11"
                            onClick={() => cancelConsult(selectedRow)}
                          >
                            <XCircle className="w-4 h-4 mr-1" />
                            {ui("Cancel")}
                          </Button>
                        </>
                      )}
                    </div>
                    </>
                    )}
                  </CardContent>
                </Card>
              )}
            </section>
          </div>
        )}
      </div>

      {/* New e-consult dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{ui("New e-consult")}</DialogTitle>
            <DialogDescription>
              {ui("The clinical question becomes the first message in the thread.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="ec-patient">{ui("Patient")}</Label>
              <Select value={newConsult.patientId} onValueChange={(v) => setNewConsult((s) => ({ ...s, patientId: v }))}>
                <SelectTrigger id="ec-patient" className="min-h-11">
                  <SelectValue placeholder={ui("Select patient")} />
                </SelectTrigger>
                <SelectContent>
                  {patients.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="ec-specialty">{ui("Specialty")}</Label>
                <Select value={newConsult.specialty} onValueChange={(v) => setNewConsult((s) => ({ ...s, specialty: v }))}>
                  <SelectTrigger id="ec-specialty" className="min-h-11">
                    <SelectValue placeholder={ui("Select specialty")} />
                  </SelectTrigger>
                  <SelectContent>
                    {SPECIALTIES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {specialtyLabel(s)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="ec-urgency">{ui("Urgency")}</Label>
                <Select value={newConsult.urgency} onValueChange={(v) => setNewConsult((s) => ({ ...s, urgency: v }))}>
                  <SelectTrigger id="ec-urgency" className="min-h-11">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="routine">{ui("Routine")}</SelectItem>
                    <SelectItem value="urgent">{ui("Urgent (same day)")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ec-question">{ui("Clinical question")}</Label>
              <Textarea
                id="ec-question"
                placeholder={ui("e.g. 58M with CKD3 — is apixaban still preferred over warfarin at eGFR 38?")}
                className="min-h-20"
                value={newConsult.question}
                onChange={(e) => setNewConsult((s) => ({ ...s, question: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ec-summary">{ui("Patient context (optional)")}</Label>
              <Textarea
                placeholder={ui("Relevant history, medications, recent results…")}
                className="min-h-20"
                value={newConsult.summary}
                onChange={(e) => setNewConsult((s) => ({ ...s, summary: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" className="min-h-11" onClick={() => setDialogOpen(false)}>
              {ui("Cancel")}
            </Button>
            <Button
              className="min-h-11"
              disabled={!newConsult.patientId || !newConsult.specialty || !newConsult.question.trim() || saving}
              onClick={createConsult}
            >
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {ui("Create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Close & bill dialog */}
      <Dialog open={!!billCodeFor} onOpenChange={(o) => !o && setBillCodeFor(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{ui("Close and bill this e-consult")}</DialogTitle>
            <DialogDescription>
              {codeHint}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="bill-code">{ui("Billing code")}</Label>
            <Input
              id="bill-code"
              value={billCode}
              onChange={(e) => setBillCode(e.target.value)}
              className="min-h-11"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" className="min-h-11" onClick={() => setBillCodeFor(null)}>
              {ui("Back")}
            </Button>
            <Button
              className="min-h-11"
              disabled={!billCodeFor || !billCode.trim()}
              onClick={() => {
                const row = rows.find((r) => r.id === billCodeFor);
                if (row) closeConsult(row, billCode.trim());
              }}
            >
              {ui("Close & Bill")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
