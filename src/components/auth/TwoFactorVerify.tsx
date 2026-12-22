import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, ArrowLeft } from 'lucide-react';
import logoUrl from '@/assets/gptdoc-logo.png';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface TwoFactorVerifyProps {
  /** `error` is shown as it is given, so it is given in the reader's language. */
  onVerify: (code: string) => Promise<{ success: boolean; error?: string }>;
  onBack?: () => void;
  isProcessing?: boolean;
}

export function TwoFactorVerify({ onVerify, onBack, isProcessing }: TwoFactorVerifyProps) {
  const ui = useUiTranslation();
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
      setError(ui('Please enter a 6-digit code'));
      return;
    }

    if (useBackupCode && normalizedCode.length < 8) {
      setError(ui('Please enter a valid backup code'));
      return;
    }

    const result = await onVerify(normalizedCode);
    
    if (!result.success) {
      setError(result.error || ui('Invalid code'));
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md space-y-8 animate-fade-in">
        <div className="text-center">
          <img src={logoUrl} alt="GPTDoc" className="mx-auto mb-5 h-14 w-auto max-w-[220px] object-contain" />
          <h1 className="text-2xl font-bold text-foreground">{ui('Two-Factor Verification')}</h1>
          <p className="text-muted-foreground mt-2">
            {useBackupCode
              ? ui('Enter one of your backup codes')
              : ui('Enter the 6-digit code from your authenticator app')
            }
          </p>
        </div>

        <form onSubmit={handleSubmit} className="bg-card border border-border rounded-xl p-6 shadow-card space-y-4">
          <div className="space-y-2">
            <Label htmlFor="2fa-code">
              {useBackupCode ? ui('Backup Code') : ui('Authentication Code')}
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
              <p role="alert" className="text-sm text-destructive">{error}</p>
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
              ui('Verify')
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
              className="text-sm text-primary hover:underline"
            >
              {useBackupCode
                ? ui('Use authenticator app instead')
                : ui("Can't access your authenticator? Use a backup code")
              }
            </button>
          </div>
        </form>

        {onBack && (
          <p className="text-center">
            <button
              type="button"
              onClick={onBack}
              className="text-sm text-muted-foreground hover:text-foreground flex items-center justify-center gap-1 mx-auto"
            >
              <ArrowLeft className="w-3 h-3" />
              {ui('Back to Sign In')}
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
