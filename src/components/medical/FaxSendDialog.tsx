import { useState } from 'react';
import { Loader2, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { sendFax, type FaxJob } from '@/lib/fax';

/**
 * One dialog for every screen that faxes a document (referrals,
 * prescriptions). The server writes the job ledger and the PHI-disclosure
 * audit row before anything leaves; this dialog's only honesty duty is the
 * unconfigured case — a 503 means the document is QUEUED, and the message
 * says so instead of celebrating.
 */
export function FaxSendDialog({
  open,
  onOpenChange,
  subject,
  contentText,
  patientId,
  documentKind,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subject: string;
  contentText: string;
  patientId?: string | null;
  documentKind: FaxJob['document_kind'];
  onSent?: (jobId: string) => void;
}) {
  const { toast } = useToast();
  const [recipientName, setRecipientName] = useState('');
  const [recipientFax, setRecipientFax] = useState('');
  const [busy, setBusy] = useState(false);
  const [unconfigured, setUnconfigured] = useState(false);

  const digits = recipientFax.replace(/\D/g, '');
  const numberOk = digits.length === 10 || (digits.length === 11 && digits.startsWith('1'));

  const send = async () => {
    setBusy(true);
    const outcome = await sendFax({
      recipientName: recipientName.trim(),
      recipientFax: digits,
      subject,
      contentText,
      patientId: patientId ?? null,
      documentKind,
    });
    setBusy(false);

    if (outcome.ok) {
      toast({
        title: 'Fax accepted by the provider',
        description: 'Accepted for transmission — not yet confirmation it printed at the far end.',
      });
      if (outcome.jobId) onSent?.(outcome.jobId);
      onOpenChange(false);
      return;
    }
    if (outcome.unconfigured) {
      setUnconfigured(true);
      return;
    }
    toast({ title: 'Fax failed', description: outcome.error, variant: 'destructive' });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Fax this document</DialogTitle>
        </DialogHeader>

        {unconfigured ? (
          <div className="space-y-3 text-sm">
            <p className="font-medium text-foreground">No fax provider is configured.</p>
            <p className="text-muted-foreground">
              The document was queued, not sent. Sending requires a contracted fax provider that
              holds PHI in Canada: set <code className="font-mono text-xs">FAX_PROVIDER</code> and
              its credentials on the server (see <code className="font-mono text-xs">server/.env.example</code>),
              then retry. Until then, print and use the clinic&apos;s fax machine.
            </p>
            <Button variant="outline" className="min-h-11" onClick={() => window.print()}>
              <Printer className="w-4 h-4 mr-2" />
              Print instead
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="fax-recipient-name">Recipient</Label>
              <Input
                id="fax-recipient-name"
                value={recipientName}
                placeholder="Dr. Specialist / Pharmacy name"
                onChange={(e) => setRecipientName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="fax-recipient-number">Fax number</Label>
              <Input
                id="fax-recipient-number"
                value={recipientFax}
                inputMode="tel"
                placeholder="(416) 555-0000"
                onChange={(e) => setRecipientFax(e.target.value)}
              />
              {recipientFax && !numberOk && (
                <p className="text-xs text-destructive">Enter a 10-digit number (or 11 starting with 1).</p>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Faxing disclosing this document is recorded in the audit trail before it leaves.
              Double-check the number — a misdialed fax is a privacy breach.
            </p>
          </div>
        )}

        {!unconfigured && (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void send()} disabled={busy || !recipientName.trim() || !numberOk}>
              {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              Send fax
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
