import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Video, Copy, ExternalLink, ShieldCheck, NotebookPen } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { format } from "date-fns";

type Appt = { id: string; patient_name: string; scheduled_at: string };

function genRoomName(seed: string) {
  // Stable, opaque room ID
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return `lov-${h.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function VideoVisitRoomView() {
  const { user } = useAuth();
  const [appts, setAppts] = useState<Appt[]>([]);
  const [selected, setSelected] = useState<Appt | null>(null);
  const [room, setRoom] = useState<string>("");
  const [consent, setConsent] = useState(false);
  const [inCall, setInCall] = useState(false);
  const [notes, setNotes] = useState("");

  useEffect(() => {
    (async () => {
      if (!user) return;
      const { data } = await supabase
        .from("appointments")
        .select("id, patient_name, scheduled_at")
        .eq("physician_id", user.id)
        .eq("appointment_type", "telehealth")
        .gte("scheduled_at", new Date(Date.now() - 86400000).toISOString())
        .order("scheduled_at", { ascending: true })
        .limit(20);
      setAppts((data as Appt[]) || []);
    })();
  }, [user]);

  const roomUrl = useMemo(
    () => (room ? `https://meet.jit.si/${room}` : ""),
    [room]
  );

  function pickAppointment(a: Appt) {
    setSelected(a);
    setRoom(genRoomName(a.id));
    setConsent(false);
    setInCall(false);
    setNotes("");
  }

  function startCall() {
    if (!consent) {
      toast.error("Patient consent must be captured before starting the visit.");
      return;
    }
    setInCall(true);
  }

  async function saveNote() {
    if (!user || !selected || !notes.trim()) return;
    const { error } = await supabase.from("patient_notes").insert({
      physician_id: user.id,
      patient_name: selected.patient_name,
      chief_complaint: "Telehealth visit",
      notes: `[Video visit ${room}]\n\n${notes}`,
    });
    if (error) toast.error(error.message);
    else toast.success("Visit note saved");
  }

  return (
    <div className="container mx-auto p-6 space-y-6">
      <div className="flex items-center gap-3">
        <Video className="w-7 h-7 text-primary" />
        <div>
          <h1 className="text-2xl font-bold">Video Visit Room</h1>
          <p className="text-sm text-muted-foreground">
            Browser-based video visits with consent capture and in-call notes.
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Upcoming Telehealth</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {appts.length === 0 && (
              <p className="text-sm text-muted-foreground">No telehealth appointments scheduled.</p>
            )}
            {appts.map((a) => (
              <button
                key={a.id}
                onClick={() => pickAppointment(a)}
                className={`w-full text-left p-3 rounded border hover:bg-accent transition ${
                  selected?.id === a.id ? "bg-accent border-primary" : ""
                }`}
              >
                <div className="font-medium text-sm">{a.patient_name}</div>
                <div className="text-xs text-muted-foreground">
                  {format(new Date(a.scheduled_at), "MMM d, h:mm a")}
                </div>
              </button>
            ))}
            <div className="pt-2 border-t">
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => {
                  const ad: Appt = {
                    id: crypto.randomUUID(),
                    patient_name: "Ad-hoc visit",
                    scheduled_at: new Date().toISOString(),
                  };
                  pickAppointment(ad);
                }}
              >
                Start ad-hoc room
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          {!selected ? (
            <Card>
              <CardContent className="p-12 text-center text-muted-foreground">
                Select an appointment or start an ad-hoc room to begin.
              </CardContent>
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base flex items-center justify-between">
                    <span>{selected.patient_name}</span>
                    <Badge variant="secondary">{room}</Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex gap-2">
                    <Input value={roomUrl} readOnly className="font-mono text-xs" />
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => {
                        navigator.clipboard.writeText(roomUrl);
                        toast.success("Patient link copied");
                      }}
                    >
                      <Copy className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => window.open(roomUrl, "_blank")}
                    >
                      <ExternalLink className="w-4 h-4" />
                    </Button>
                  </div>
                  <div className="flex items-start gap-2 p-3 rounded bg-muted/40 border">
                    <ShieldCheck className="w-4 h-4 mt-0.5 text-primary" />
                    <div className="flex-1">
                      <label className="flex items-start gap-2 text-sm cursor-pointer">
                        <Checkbox
                          checked={consent}
                          onCheckedChange={(v) => setConsent(v === true)}
                        />
                        <span>
                          Patient verbally consented to a telehealth visit. They
                          understand audio/video will not be recorded by the
                          platform and that PHI may transit the public internet.
                        </span>
                      </label>
                    </div>
                  </div>
                  {!inCall ? (
                    <Button onClick={startCall} className="w-full" disabled={!consent}>
                      <Video className="w-4 h-4 mr-2" />
                      Start Visit
                    </Button>
                  ) : (
                    <Button
                      variant="destructive"
                      onClick={() => setInCall(false)}
                      className="w-full"
                    >
                      End Visit
                    </Button>
                  )}
                </CardContent>
              </Card>

              {inCall && (
                <Card>
                  <CardContent className="p-0">
                    <iframe
                      title="Video visit"
                      src={`${roomUrl}#config.prejoinPageEnabled=false`}
                      allow="camera; microphone; fullscreen; display-capture; autoplay"
                      className="w-full h-[60vh] rounded-md border-0"
                    />
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <NotebookPen className="w-4 h-4" /> In-Call Notes
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Label htmlFor="vc-notes" className="sr-only">Notes</Label>
                  <Textarea
                    id="vc-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Document observations, plan, and follow-up..."
                    rows={6}
                  />
                  <Button onClick={saveNote} disabled={!notes.trim()}>
                    Save as Patient Note
                  </Button>
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
