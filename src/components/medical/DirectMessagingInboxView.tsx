import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Inbox, AlertCircle } from "lucide-react";

// This screen had no Direct connection behind it and never has. It shipped with
// two fabricated incoming consults — a cardiology note telling the physician to
// uptitrate a patient's lisinopril, and a pathology result reading "basal cell
// carcinoma, margins clear" — presented as real messages from named outside
// providers under a green ShieldCheck badge and a Direct address
// (dr.smith@direct.lovableclinic.org) that was never provisioned. Compose wrote
// the message to localStorage, raised "Message sent securely", and transmitted
// nothing: a referral or a result could be acted on, or believed delivered,
// with no message and no sender anywhere behind it.

export function DirectMessagingInboxView() {
  return (
    <div className="p-6 space-y-6 max-w-3xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Inbox className="w-6 h-6 text-primary" />
          Direct Secure Messaging
        </h1>
        <p className="text-muted-foreground text-sm">
          Provider-to-provider Direct messaging is not available in this deployment.
        </p>
      </div>

      <Card className="border-warning/40">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <AlertCircle className="w-5 h-5 text-warning" />
            No Direct connection is configured
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            This practice has no Direct (DirectTrust / HISP) account attached, so there is
            no Direct address to receive at and no route to send on. Nothing can arrive in
            this inbox, and nothing composed here would leave the browser.
          </p>
          <p>
            Consult replies, referrals and outside results have to be exchanged through
            whatever channel the practice actually uses — fax, a portal, or a HISP account
            once one is connected. Do not treat the absence of messages here as the absence
            of results elsewhere.
          </p>
          <p>
            If this screen showed you messages or told you a message was sent before now,
            none of it was real: the messages were sample content built into the page and
            anything you sent was written to this browser's local storage only.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
