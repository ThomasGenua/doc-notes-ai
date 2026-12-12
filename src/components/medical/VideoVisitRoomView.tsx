import { usePracticeJurisdiction } from '@/hooks/usePracticeJurisdiction';
import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Video, Copy, ExternalLink, ShieldCheck, NotebookPen, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api/client";
import { recordTelehealthDisclosure, requestTelehealthRoomToken } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { bridgeMismatch, bridgeSettings, clinicianRoomUrl, patientRoomUrl } from "@/lib/videoBridge";
import { format } from "date-fns";

type Appt = { id: string; patient_id: string | null; patient_name: string; scheduled_at: string };

/**
 * Where video visits are hosted (src/lib/videoBridge.ts, docs/video-bridge.md).
 *
 * On the public meet.jit.si bridge the room name is the only access control
 * there is: anyone who knows or guesses it joins the consultation, with no
 * account, no lobby and no password. The screen refuses it unless
 * VITE_ALLOW_PUBLIC_BRIDGE=true, which is for demos only — a banner used to be
 * the whole control, and the button next to it worked.
 *
 * VITE_JITSI_DOMAIN points at a private bridge. With VITE_JITSI_TOKEN_AUTH=true
 * the clinician's room is opened with a token the API mints, so the room only
 * exists once a signed-in clinician opens it and the patient waits in the lobby.
 */
const BRIDGE = bridgeSettings({
  VITE_JITSI_DOMAIN: import.meta.env.VITE_JITSI_DOMAIN,
  VITE_ALLOW_PUBLIC_BRIDGE: import.meta.env.VITE_ALLOW_PUBLIC_BRIDGE,
  VITE_JITSI_TOKEN_AUTH: import.meta.env.VITE_JITSI_TOKEN_AUTH,
});
const JITSI_DOMAIN = BRIDGE.domain;
const USING_PUBLIC_BRIDGE = BRIDGE.isPublic;
const BRIDGE_BLOCKED = BRIDGE.blocked;

/**
 * The wording the clinician attests to, stored with the consent record.
 *
 * Names the bridge, because "a third-party video platform" is not something a
 * patient can meaningfully consent to and not something a college could audit.
 * The previous version was fixed text that made no distinction between a
 * contracted provider and the public bridge.
 */
export function consentWording(bridge: string): string {
  return (
    "Patient verbally consented to a telehealth visit, was informed of the limitations of " +
    `remote assessment, and consented to the encounter being carried over ${bridge}` +
    (bridge === "meet.jit.si"
      ? ", a public video service operating under no data-processing agreement with this practice"
      : "") +
    ". Consent attested by the treating clinician."
  );
}

/**
 * A room name nobody can guess.
 *
 * The previous version was a 32-bit non-cryptographic hash of the appointment
 * id plus five characters of Math.random(). Both halves are a problem: the hash
 * is deterministic, so the same appointment always produced the same room, and
 * Math.random() is not a CSPRNG and contributes perhaps 25 guessable bits. On a
 * public bridge where the room name IS the access control, that is the whole
 * security of the call.
 *
 * 128 bits from crypto.getRandomValues instead, and no input derived from the
 * appointment — a room name should not encode which appointment it belongs to.
 */
function genRoomName() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `gptdoc-${id}`;
}

export function VideoVisitRoomView() {
  const practice = usePracticeJurisdiction();
  const { user } = useAuth();
  const [appts, setAppts] = useState<Appt[]>([]);
  const [selected, setSelected] = useState<Appt | null>(null);
  const [room, setRoom] = useState<string>("");
  const [consent, setConsent] = useState(false);
  const [inCall, setInCall] = useState(false);
  const [notes, setNotes] = useState("");
  const [clinicianToken, setClinicianToken] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    (async () => {
      if (!user) return;
      const { data } = await api
        .from("appointments")
        .select("id, patient_id, patient_name, scheduled_at")
        .eq("physician_id", user.id)
        .eq("appointment_type", "telehealth")
        .gte("scheduled_at", new Date(Date.now() - 86400000).toISOString())
        .order("scheduled_at", { ascending: true })
        .limit(20);
      setAppts((data as Appt[]) || []);
    })();
  }, [user]);

  const roomUrl = useMemo(() => (room ? patientRoomUrl(JITSI_DOMAIN, room) : ""), [room]);

  function pickAppointment(a: Appt) {
    setSelected(a);
    setRoom(genRoomName());
    setClinicianToken(null);
    setConsent(false);
    setInCall(false);
    setNotes("");
  }

  /**
   * Records the consent, then starts the call.
   *
   * The checkbox used to live only in React state: it gated this function and
   * then vanished when the component unmounted. So the app required consent,
   * asserted consent, and kept no evidence that consent was ever obtained —
   * which for a telehealth encounter is the one thing a college would ask for.
   * It now writes a consent_forms row naming the patient, the clinician who
   * attested it, and the wording they attested to.
   *
   * A failed write does NOT block the visit. Consent here is a documentation
   * obligation rather than a safety interlock, and a database blip should not
   * cancel a patient's appointment — but the failure is surfaced loudly and
   * names what the clinician has to do instead, rather than leaving them
   * believing a record exists.
   */
  async function startCall() {
    if (!consent) {
      toast.error("Patient consent must be captured before starting the visit.");
      return;
    }

    if (BRIDGE_BLOCKED) {
      toast.error("Video visits are disabled while no private bridge is configured.");
      return;
    }

    if (BRIDGE.tokenAuth) {
      // The bridge will not open a room without a token, so there is nothing
      // to fall back to: a failure here means no visit, said plainly, before
      // any consent or disclosure is recorded for a call that never happened.
      setStarting(true);
      const { data, error } = await requestTelehealthRoomToken(room);
      setStarting(false);
      if (error || !data) {
        toast.error(`Could not open the video room: ${error?.message ?? "no token returned"}.`);
        return;
      }
      if (bridgeMismatch(JITSI_DOMAIN, data.domain)) {
        toast.error(
          `The server issues rooms on ${data.domain}, but this app is built for ${JITSI_DOMAIN}. ` +
            "Ask your administrator to align JITSI_DOMAIN and VITE_JITSI_DOMAIN.",
        );
        return;
      }
      setClinicianToken(data.token);
    }

    if (selected?.patient_id) {
      // A video visit transmits the patient's face and voice to a bridge run by
      // someone else. Every other third-party transmission here records a
      // disclosure first; this one recorded nothing, which made the largest
      // disclosure the product makes the only one absent from the trail.
      //
      // Not an interlock, unlike the AI paths — the room link is shared out of
      // band and the patient may already be in the room, so refusing to start
      // would keep the clinician out of their own patient's consultation
      // without stopping any data flow. Surfaced loudly instead.
      const disclosure = await recordTelehealthDisclosure(
        selected.patient_id,
        room,
        JITSI_DOMAIN,
      );
      if (!disclosure.recorded) {
        toast.error(
          `Disclosure not recorded (${disclosure.reason ?? "unknown"}) — note in the chart that ` +
            `this visit was carried over ${JITSI_DOMAIN}.`,
        );
      }

      const { error } = await api.from("consent_forms").insert({
        patient_id: selected.patient_id,
        form_type: "telehealth",
        form_version: "1",
        form_content: consentWording(JITSI_DOMAIN),
        signed_at: new Date().toISOString(),
        signed_by_name: selected.patient_name,
        // Verbal consent, attested by the clinician rather than signed by the
        // patient — so the clinician is the witness, and the record says which
        // of the two it was.
        witness_name: user?.email ?? "attending clinician",
        status: "signed",
      });

      if (error) {
        toast.error(
          "Consent could not be recorded — document it in the visit note before proceeding.",
        );
      } else {
        toast.success("Telehealth consent recorded on the patient's chart");
      }
    } else {
      // No chart, so neither the consent nor the disclosure can be attached to
      // a patient. Both are named, because "consent cannot be attached" alone
      // would leave a clinician assuming the disclosure was still recorded.
      toast.warning(
        "Ad-hoc room: no chart, so neither consent nor the disclosure to " +
          `${JITSI_DOMAIN} can be recorded. Document both in the visit note.`,
      );
    }

    setInCall(true);
  }

  async function saveNote() {
    if (!user || !selected || !notes.trim()) return;
    const { error } = await api.from("patient_notes").insert({
      physician_id: user.id,
      patient_name: selected.patient_name,
      chief_complaint: "Telehealth visit",
      notes: `[Video visit ${room}]\n\n${notes}`,
    });
    if (error) toast.error(error.message);
    else toast.success("Visit note saved");
  }

  if (USING_PUBLIC_BRIDGE && (practice.loading || practice.failed || practice.code === 'US')) {
    return <p>Public video rooms are unavailable for this practice.</p>;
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

      {USING_PUBLIC_BRIDGE && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 flex gap-2 text-sm">
          <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">
              {BRIDGE_BLOCKED
                ? "Video visits are disabled: no private bridge is configured."
                : "These visits run on the public meet.jit.si bridge."}
            </p>
            <p className="text-muted-foreground">
              Anyone who obtains the room link can join the consultation — there is no account,
              lobby or password in front of it, and no data-processing agreement covering it. Set
              VITE_JITSI_DOMAIN to a private deployment, or use a contracted healthcare video
              provider, before seeing patients this way.
            </p>
            {BRIDGE_BLOCKED && (
              <p className="text-muted-foreground mt-1">
                For a demo or local development, set VITE_ALLOW_PUBLIC_BRIDGE=true. Do not set it
                on a deployment that sees patients.
              </p>
            )}
          </div>
        </div>
      )}

      {!USING_PUBLIC_BRIDGE && !BRIDGE.tokenAuth && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 flex gap-2 text-sm">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <p className="text-muted-foreground">
            Visits run on {JITSI_DOMAIN}. This app does not sign clinicians in to it, so whoever
            operates it must require authentication and a lobby there. For a self-hosted Jitsi, set
            VITE_JITSI_TOKEN_AUTH=true with the server&apos;s JITSI_* settings (docs/video-bridge.md).
          </p>
        </div>
      )}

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
                    // No chart behind an ad-hoc room, so consent cannot be
                    // linked to a patient — startCall says so rather than
                    // silently recording nothing.
                    patient_id: null,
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
                          Patient verbally consented to a telehealth visit, and
                          understands the encounter is carried over {JITSI_DOMAIN}
                          {USING_PUBLIC_BRIDGE
                            ? ", a public service under no agreement with this practice"
                            : ""}
                          , with audio and video travelling over the public internet.
                        </span>
                      </label>
                    </div>
                  </div>
                  {!inCall ? (
                    <Button
                      onClick={() => void startCall()}
                      className="w-full"
                      disabled={!consent || BRIDGE_BLOCKED || starting}
                    >
                      <Video className="w-4 h-4 mr-2" />
                      {BRIDGE_BLOCKED ? "Video visits disabled" : starting ? "Opening room…" : "Start Visit"}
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
                      src={clinicianRoomUrl(JITSI_DOMAIN, room, clinicianToken)}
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
