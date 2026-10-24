import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useTwoFactorAuth } from '@/hooks/useTwoFactorAuth';
import { toast } from 'sonner';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { TwoFactorCodeField } from '@/components/auth/TwoFactorCodeField';
import { twoFactorCodeComplete } from '@/lib/twoFactorCode';

interface DisableTwoFactorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDisabled?: () => void;
}

export function DisableTwoFactorDialog({ open, onOpenChange, onDisabled }: DisableTwoFactorDialogProps) {
  const ui = useUiTranslation();
  const { disable, isProcessing } = useTwoFactorAuth();
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState(false);
  const [error, setError] = useState('');

  const reset = () => {
    setCode('');
    setBackup(false);
    setError('');
  };

  const handleDisable = async () => {
    if (!twoFactorCodeComplete(code, backup)) {
      setError(ui(backup ? 'Please enter a valid backup code' : 'Please enter a 6-digit code'));
      return;
    }

    const result = await disable(code);
    
    if (result.success) {
      toast.success(ui('Two-factor authentication disabled'));
      reset();
      onOpenChange(false);
      onDisabled?.();
    } else {
      setError(result.code === 'invalid_code' ? ui('Invalid verification code') : result.error || ui('Invalid code'));
    }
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
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-destructive" />
            {ui('Disable Two-Factor Authentication')}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {ui("This will make your account less secure. You'll no longer need a verification code to sign in.")}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="py-4 space-y-4">
          <div className="p-4 border border-warning/30 bg-warning/10 rounded-lg">
            <p className="text-sm text-muted-foreground">
              <strong>{ui('Warning:')}</strong>{' '}
              {ui('Two-factor authentication is one of the safeguards for the patient health information in your account. Without it, your password alone protects that information.')}
            </p>
          </div>

          <TwoFactorCodeField
            id="disable-2fa-code"
            value={code}
            onChange={(next) => {
              setCode(next);
              setError('');
            }}
            backup={backup}
            onBackupChange={(next) => {
              setBackup(next);
              setCode('');
              setError('');
            }}
            error={error}
          />
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel onClick={reset}>{ui('Cancel')}</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={handleDisable}
            disabled={!twoFactorCodeComplete(code, backup) || isProcessing}
          >
            {isProcessing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              ui('Disable 2FA')
            )}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
