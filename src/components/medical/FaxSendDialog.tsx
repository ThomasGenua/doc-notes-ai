import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { sendFax, type FaxJob } from '@/lib/fax';

/**
 * One dialog for every screen that faxes a document (referrals,
 * prescriptions). The server writes the job ledger and the PHI-disclosure
 * audit row before anything leaves; this dialog's only honesty duty is the
 * unconfigured case — a 503 means NOTHING was sent, and the message says so
 * instead of celebrating (or, as it once did, promising it was "queued": no
 * job drains that queue when a provider appears, so the clinician who trusted
 * the word would have a referral that never went).
 */
export function FaxSendDialog({
  open,
  onOpenChange,
  subject,
  contentText,
  patientId,
  documentKind,
  defaultRecipientName = '',
  defaultRecipientFax = '',
  referralId = null,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subject: string;
  contentText: string;
  patientId?: string | null;
  documentKind: FaxJob['document_kind'];
  /** Filled in when the dialog opens, and still the clinician's to change. */
  defaultRecipientName?: string;
  defaultRecipientFax?: string;
  referralId?: string | null;
  onSent?: (jobId: string) => void;
}) {
  const ui = useUiTranslation();
  const { toast } = useToast();
  const [recipientName, setRecipientName] = useState(defaultRecipientName);
  const [recipientFax, setRecipientFax] = useState('');
  const [busy, setBusy] = useState(false);
  const [unconfigured, setUnconfigured] = useState(false);

  // Each time it opens: the recipient suggested for this document, an empty number, and a
  // fresh look at whether a provider is set up. The dialog stays mounted between letters.
  useEffect(() => {
    if (!open) return;
    setRecipientName(defaultRecipientName);
    setRecipientFax(defaultRecipientFax);
    setUnconfigured(false);
  }, [open, defaultRecipientName, defaultRecipientFax]);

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
      ...(referralId ? { referralId } : {}),
    });
    setBusy(false);

    if (outcome.ok) {
      toast({
        title: ui('Fax accepted by the provider'),
        description: ui('Accepted for transmission — not yet confirmation it printed at the far end.'),
      });
      if (outcome.jobId) onSent?.(outcome.jobId);
      onOpenChange(false);
      return;
    }
    if (outcome.unconfigured) {
      setUnconfigured(true);
      return;
    }
    toast({ title: ui('Fax failed'), description: outcome.error, variant: 'destructive' });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{ui('Fax this document')}</DialogTitle>
        </DialogHeader>

        {unconfigured ? (
          <div className="space-y-3 text-sm" role="alert">
            <p className="font-medium text-foreground">{ui('Nothing was sent. No fax provider is set up for this clinic.')}</p>
            <p className="text-muted-foreground">
              {ui("Print the document and use the clinic's fax machine, or ask whoever runs your GPTDoc system to set up faxing.")}
            </p>
            <Button variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>
              {ui('Close')}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="fax-recipient-name">{ui('Recipient')}</Label>
              <Input
                id="fax-recipient-name"
                value={recipientName}
                placeholder={ui('Dr. Specialist / Pharmacy name')}
                onChange={(e) => setRecipientName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="fax-recipient-number">{ui('Fax number')}</Label>
              <Input
                id="fax-recipient-number"
                value={recipientFax}
                inputMode="tel"
                placeholder="(416) 555-0000"
                onChange={(e) => setRecipientFax(e.target.value)}
              />
              {recipientFax && !numberOk && (
                <p className="text-xs text-destructive">{ui('Enter a 10-digit number (or 11 starting with 1).')}</p>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {ui('Faxing this document is recorded in the audit trail before it leaves. Double-check the number — a misdialed fax is a privacy breach.')}
            </p>
          </div>
        )}

        {!unconfigured && (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              {ui('Cancel')}
            </Button>
            <Button onClick={() => void send()} disabled={busy || !recipientName.trim() || !numberOk}>
              {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              {ui('Send fax')}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
