import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, ArrowLeft } from 'lucide-react';
import { Brand } from '@/components/Brand';

interface TwoFactorVerifyProps {
  onVerify: (code: string) => Promise<{ success: boolean; error?: string }>;
  onBack?: () => void;
  isProcessing?: boolean;
}

export function TwoFactorVerify({ onVerify, onBack, isProcessing }: TwoFactorVerifyProps) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    
    const normalizedCode = useBackupCode 
      ? code.toUpperCase().replace(/[^A-Z0-9-]/g, '')
      : code.replace(/\D/g, '');
    
    if (!useBackupCode && normalizedCode.length !== 6) {
      setError('Please enter a 6-digit code');
      return;
    }

    if (useBackupCode && normalizedCode.length < 8) {
      setError('Please enter a valid backup code');
      return;
    }

    const result = await onVerify(normalizedCode);
    
    if (!result.success) {
      setError(result.error || 'Invalid code');
    }
  };

  return (
    <div className="auth-canvas flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-md space-y-8 animate-fade-in">
        <div className="text-center">
          <Brand className="mb-5" />
          <h1 className="text-2xl font-bold text-foreground">Two-Factor Verification</h1>
          <p className="text-muted-foreground mt-2">
            {useBackupCode 
              ? 'Enter one of your backup codes'
              : 'Enter the 6-digit code from your authenticator app'
            }
          </p>
        </div>

        <form onSubmit={handleSubmit} className="auth-panel space-y-4">
          <div className="space-y-2">
            <Label htmlFor="2fa-code">
              {useBackupCode ? 'Backup Code' : 'Authentication Code'}
            </Label>
            <Input
              id="2fa-code"
              type="text"
              inputMode={useBackupCode ? 'text' : 'numeric'}
              pattern={useBackupCode ? undefined : '[0-9]*'}
              maxLength={useBackupCode ? 9 : 6}
              placeholder={useBackupCode ? 'XXXX-XXXX' : '000000'}
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setError('');
              }}
              className={`text-center text-2xl tracking-widest font-mono ${
                error ? 'border-destructive' : ''
              }`}
              autoFocus
              autoComplete="one-time-code"
            />
            {error && (
              <p className="min-h-10 text-sm text-destructive">{error}</p>
            )}
          </div>

          <Button 
            type="submit" 
            variant="medical" 
            className="w-full" 
            disabled={isProcessing}
          >
            {isProcessing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              'Verify'
            )}
          </Button>

          <div className="text-center">
            <button
              type="button"
              onClick={() => {
                setUseBackupCode(!useBackupCode);
                setCode('');
                setError('');
              }}
              className="min-h-10 text-sm text-primary hover:underline"
            >
              {useBackupCode 
                ? 'Use authenticator app instead'
                : "Can't access your authenticator? Use a backup code"
              }
            </button>
          </div>
        </form>

        {onBack && (
          <p className="text-center">
            <button
              type="button"
              onClick={onBack}
              className="min-h-10 text-sm text-muted-foreground hover:text-foreground flex items-center justify-center gap-1 mx-auto"
            >
              <ArrowLeft className="w-3 h-3" />
              Back to Sign In
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
