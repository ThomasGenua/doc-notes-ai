import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Inbox, AlertTriangle, FileText, MessageSquare } from "lucide-react";
import type { ViewType } from "@/types/medical";

interface Props {
  onNavigate?: (view: ViewType) => void;
}

/**
 * Direct Secure Messaging — not connected.
 *
 * This screen used to accept a recipient, a subject and a body, write the
 * message to localStorage, and report **"Message sent securely"**. Nothing was
 * transmitted. A clinician sending a consult summary or a discharge note to
 * another provider was told it had gone, and it had not — which is worse than
 * an error, because an error prompts a phone call and a success does not.
 *
 * It also seeded two fabricated inbound messages on first load: a cardiology
 * consult recommending an ACE-inhibitor uptitration for a named patient, and a
 * pathology result reading "basal cell carcinoma, margins clear". Those are
 * results a clinician acts on, or reasonably stops chasing, and neither came
 * from anywhere.
 *
 * Direct messaging cannot be stubbed honestly. It requires a HISP, X.509
 * certificates issued against a DirectTrust-anchored bundle, and a real
 * address for this practice — none of which exist in this deployment. So the
 * screen states that and points at the two channels that do work, rather than
 * offering a compose box that goes nowhere.
 */
export function DirectMessagingInboxView({ onNavigate }: Props) {
  return (
    <div className="p-6 space-y-6 max-w-3xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Inbox className="w-6 h-6 text-muted-foreground" />
          Direct Secure Messaging
        </h1>
        <p className="text-muted-foreground text-sm">Provider-to-provider messaging over the Direct protocol.</p>
      </div>

      <Card className="border-warning/40 bg-warning/5">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-warning" />
            Not connected
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>
            This practice has no Direct address and no HISP connection, so nothing can be sent or received
            here. Direct messaging needs a Health Information Service Provider, certificates issued against a
            DirectTrust-anchored trust bundle, and an address provisioned for this practice.
          </p>
          <p className="text-muted-foreground">
            Earlier builds of this screen accepted a message and reported it as sent securely. Nothing was
            transmitted. If you used it, assume the recipient never received anything.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">What does work</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <button
            type="button"
            onClick={() => onNavigate?.("referral-letter")}
            className="w-full text-left flex items-start gap-3 p-3 rounded-md border hover:bg-accent/40 transition"
          >
            <FileText className="w-4 h-4 mt-0.5 text-primary" />
            <span>
              <span className="block text-sm font-medium">Referral letters</span>
              <span className="block text-xs text-muted-foreground">
                Compose a letter to another provider and track its status. Delivery is by whatever route you
                normally use — the letter itself is real and stored on the chart.
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate?.("portal-messages")}
            className="w-full text-left flex items-start gap-3 p-3 rounded-md border hover:bg-accent/40 transition"
          >
            <MessageSquare className="w-4 h-4 mt-0.5 text-primary" />
            <span>
              <span className="block text-sm font-medium">Portal messages</span>
              <span className="block text-xs text-muted-foreground">
                Secure messaging with patients who have an active portal account. These are delivered and
                readable in the patient portal.
              </span>
            </span>
          </button>
        </CardContent>
      </Card>

      {onNavigate && (
        <Button variant="outline" onClick={() => onNavigate("dashboard")}>
          Back to dashboard
        </Button>
      )}
    </div>
  );
}
