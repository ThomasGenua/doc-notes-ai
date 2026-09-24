import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { AlertTriangle, Check, Copy, Download, Loader2, RefreshCw } from 'lucide-react';
import { useTwoFactorAuth } from '@/hooks/useTwoFactorAuth';
import { toast } from 'sonner';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface RegenerateBackupCodesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Issues a fresh set of 2FA backup codes.
 *
 * The security settings page previously offered this as a button that raised
 * "Regenerate backup codes coming soon" — but the `regenerate-backup` action in
 * the two-factor-auth edge function and `regenerateBackupCodes()` in
 * useTwoFactorAuth were both already complete. Only this dialog was missing.
 *
 * That gap mattered more than a normal unfinished button: backup codes are the
 * sole recovery path when a clinician loses the phone holding their
 * authenticator, and each code is single-use. Someone who had spent their codes
 * had no way to obtain more, and no way back into the account.
 */
export function RegenerateBackupCodesDialog({ open, onOpenChange }: RegenerateBackupCodesDialogProps) {
  const ui = useUiTranslation();
  const { regenerateBackupCodes, isProcessing } = useTwoFactorAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [newCodes, setNewCodes] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  const reset = () => {
    setCode('');
    setError('');
    setNewCodes([]);
    setCopied(false);
  };

  const handleRegenerate = async () => {
    if (code.length !== 6) {
      setError(ui('Please enter a 6-digit code'));
      return;
    }

    const result = await regenerateBackupCodes(code);

    if (result.success && result.backupCodes) {
      setNewCodes(result.backupCodes);
      toast.success(ui('New backup codes generated'));
    } else {
      setError(result.error || ui('Invalid code'));
    }
  };

  const copyCodes = async () => {
    await navigator.clipboard.writeText(newCodes.join('\n'));
    setCopied(true);
    toast.success(ui('Backup codes copied to clipboard'));
    setTimeout(() => setCopied(false), 2000);
  };

  const downloadCodes = () => {
    const text = `gptdoc 2FA Backup Codes\n${'='.repeat(30)}\n\nKeep these codes safe. Each code can only be used once.\n\n${newCodes.join('\n')}\n\nGenerated: ${new Date().toISOString()}`;
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gptdoc-backup-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
    toast.success(ui('Backup codes downloaded'));
  };

  const close = () => {
    onOpenChange(false);
    reset();
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        {newCodes.length === 0 ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2">
                <RefreshCw className="w-5 h-5" />
                {ui('Regenerate Backup Codes')}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {ui("Use this if you've run out of codes, or think your saved copy has been seen by someone else.")}
              </AlertDialogDescription>
            </AlertDialogHeader>

            <div className="py-4 space-y-4">
              <div className="p-4 border border-warning/30 bg-warning/10 rounded-lg">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-warning flex-shrink-0 mt-0.5" />
                  <p className="text-sm text-muted-foreground">
                    {ui('Your existing backup codes stop working immediately. Make sure you can save the new ones before continuing.')}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="regen-2fa-code">
                  {ui('Enter your current 2FA code to confirm')}
                </Label>
                <Input
                  id="regen-2fa-code"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  placeholder="000000"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, ''));
                    setError('');
                  }}
                  className={`text-center text-xl tracking-widest font-mono ${
                    error ? 'border-destructive' : ''
                  }`}
                />
                {error && <p className="text-sm text-destructive">{error}</p>}
              </div>
            </div>

            <AlertDialogFooter>
              <AlertDialogCancel onClick={reset}>{ui('Cancel')}</AlertDialogCancel>
              <Button onClick={handleRegenerate} disabled={code.length !== 6 || isProcessing}>
                {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : ui('Generate new codes')}
              </Button>
            </AlertDialogFooter>
          </>
        ) : (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>{ui('Save your new backup codes')}</AlertDialogTitle>
              <AlertDialogDescription>
                {ui("Each code works once. Store them somewhere you can reach without your phone — this is the only time they're shown.")}
              </AlertDialogDescription>
            </AlertDialogHeader>

            <div className="py-4 space-y-4">
              <div className="grid grid-cols-2 gap-2 p-4 bg-muted rounded-lg font-mono text-sm">
                {newCodes.map((c) => (
                  <div key={c} className="text-center py-1">
                    {c}
                  </div>
                ))}
              </div>

              <div className="flex gap-2">
                <Button variant="outline" onClick={copyCodes} className="flex-1">
                  {copied ? (
                    <Check className="w-4 h-4 mr-2" />
                  ) : (
                    <Copy className="w-4 h-4 mr-2" />
                  )}
                  {ui('Copy')}
                </Button>
                <Button variant="outline" onClick={downloadCodes} className="flex-1">
                  <Download className="w-4 h-4 mr-2" />
                  {ui('Download')}
                </Button>
              </div>
            </div>

            <AlertDialogFooter>
              <Button onClick={close}>{ui("I've saved them")}</Button>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
