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
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useTwoFactorAuth } from '@/hooks/useTwoFactorAuth';
import { toast } from 'sonner';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface DisableTwoFactorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDisabled?: () => void;
}

export function DisableTwoFactorDialog({ open, onOpenChange, onDisabled }: DisableTwoFactorDialogProps) {
  const ui = useUiTranslation();
  const { disable, isProcessing } = useTwoFactorAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  const handleDisable = async () => {
    if (code.length !== 6) {
      setError(ui('Please enter a 6-digit code'));
      return;
    }

    const result = await disable(code);
    
    if (result.success) {
      toast.success(ui('Two-factor authentication disabled'));
      onOpenChange(false);
      onDisabled?.();
    } else {
      setError(result.error || ui('Invalid code'));
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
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
              {ui('Two-factor authentication is recommended for HIPAA compliance. Disabling it may affect your compliance status.')}
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="disable-2fa-code">
              {ui('Enter your current 2FA code to confirm')}
            </Label>
            <Input
              id="disable-2fa-code"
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
            {error && (
              <p className="text-sm text-destructive">{error}</p>
            )}
          </div>
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => setCode('')}>{ui('Cancel')}</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={handleDisable}
            disabled={code.length !== 6 || isProcessing}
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
