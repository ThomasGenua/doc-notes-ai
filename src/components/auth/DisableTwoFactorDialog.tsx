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

interface DisableTwoFactorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDisabled?: () => void;
}

export function DisableTwoFactorDialog({ open, onOpenChange, onDisabled }: DisableTwoFactorDialogProps) {
  const { disable, isProcessing } = useTwoFactorAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  const handleDisable = async () => {
    if (code.length !== 6) {
      setError('Please enter a 6-digit code');
      return;
    }

    const result = await disable(code);
    
    if (result.success) {
      toast.success('Two-factor authentication disabled');
      onOpenChange(false);
      onDisabled?.();
    } else {
      setError(result.error || 'Invalid code');
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-destructive" />
            Disable Two-Factor Authentication
          </AlertDialogTitle>
          <AlertDialogDescription>
            This will make your account less secure. You'll no longer need a verification code to sign in.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="py-4 space-y-4">
          <div className="p-4 border border-yellow-500/50 bg-yellow-500/10 rounded-lg">
            <p className="text-sm text-muted-foreground">
              <strong>Warning:</strong> Two-factor authentication is recommended for HIPAA compliance. 
              Disabling it may affect your compliance status.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="disable-2fa-code">
              Enter your current 2FA code to confirm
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
          <AlertDialogCancel onClick={() => setCode('')}>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={handleDisable}
            disabled={code.length !== 6 || isProcessing}
          >
            {isProcessing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              'Disable 2FA'
            )}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
