import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { 
  Smartphone, 
  Loader2, 
  Copy, 
  Check, 
  ShieldCheck,
  Download,
  AlertTriangle 
} from 'lucide-react';
import { useTwoFactorAuth } from '@/hooks/useTwoFactorAuth';
import { toast } from 'sonner';
import QRCode from '@/components/auth/QRCodeDisplay';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface TwoFactorSetupProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onComplete?: () => void;
}

type SetupStep = 'qr' | 'verify' | 'backup' | 'complete';

export function TwoFactorSetup({ open, onOpenChange, onComplete }: TwoFactorSetupProps) {
  const ui = useUiTranslation();
  const { startSetup, verifySetup, isProcessing } = useTwoFactorAuth();
  const [step, setStep] = useState<SetupStep>('qr');
  const [secret, setSecret] = useState('');
  const [otpauthUrl, setOtpauthUrl] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedBackup, setCopiedBackup] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // Start setup when dialog opens
  useEffect(() => {
    if (open && step === 'qr' && !secret) {
      initSetup();
    }
  }, [open]);

  // Reset state when dialog closes
  useEffect(() => {
    if (!open) {
      setStep('qr');
      setSecret('');
      setOtpauthUrl('');
      setVerificationCode('');
      setBackupCodes([]);
      setCopiedSecret(false);
      setCopiedBackup(false);
    }
  }, [open]);

  const initSetup = async () => {
    setIsLoading(true);
    const result = await startSetup();
    setIsLoading(false);
    
    if (result.success && result.secret && result.otpauthUrl) {
      setSecret(result.secret);
      setOtpauthUrl(result.otpauthUrl);
    } else {
      // The server refuses to enrol an account that is already enrolled,
      // rather than silently replacing the authenticator it already has.
      toast.error(
        result.code === 'two_factor_already_enabled'
          ? ui('Two-factor authentication is already on. Turn it off first to set up a different authenticator.')
          : result.error || ui('Failed to start 2FA setup'),
      );
      onOpenChange(false);
    }
  };

  const handleVerify = async () => {
    if (verificationCode.length !== 6) {
      toast.error(ui('Please enter a 6-digit code'));
      return;
    }

    const result = await verifySetup(verificationCode);
    
    if (result.success && result.backupCodes) {
      setBackupCodes(result.backupCodes);
      setStep('backup');
      toast.success(ui('2FA verification successful!'));
    } else {
      toast.error(result.error || ui('Invalid verification code'));
    }
  };

  const copySecret = async () => {
    await navigator.clipboard.writeText(secret);
    setCopiedSecret(true);
    toast.success(ui('Secret copied to clipboard'));
    setTimeout(() => setCopiedSecret(false), 2000);
  };

  const copyBackupCodes = async () => {
    const text = backupCodes.join('\n');
    await navigator.clipboard.writeText(text);
    setCopiedBackup(true);
    toast.success(ui('Backup codes copied to clipboard'));
    setTimeout(() => setCopiedBackup(false), 2000);
  };

  const downloadBackupCodes = () => {
    const text = `gptdoc 2FA Backup Codes\n${'='.repeat(30)}\n\nKeep these codes safe. Each code can only be used once.\n\n${backupCodes.join('\n')}\n\nGenerated: ${new Date().toISOString()}`;
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gptdoc-backup-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
    toast.success(ui('Backup codes downloaded'));
  };

  const handleComplete = () => {
    onOpenChange(false);
    onComplete?.();
    toast.success(ui('Two-factor authentication is now enabled!'));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-primary" />
            {step === 'qr' && ui('Set Up Two-Factor Authentication')}
            {step === 'verify' && ui('Verify Your Authenticator')}
            {step === 'backup' && ui('Save Your Backup Codes')}
            {step === 'complete' && ui('2FA Enabled Successfully')}
          </DialogTitle>
          <DialogDescription>
            {step === 'qr' && ui('Scan the QR code with your authenticator app (Google Authenticator, Authy, etc.)')}
            {step === 'verify' && ui('Enter the 6-digit code from your authenticator app')}
            {step === 'backup' && ui('Save these backup codes in a secure location')}
            {step === 'complete' && ui('Your account is now protected with 2FA')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {/* QR Code Step */}
          {step === 'qr' && (
            <>
              {isLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="w-8 h-8 animate-spin text-primary" />
                </div>
              ) : (
                <>
                  <div className="flex justify-center">
                    <QRCode value={otpauthUrl} size={200} />
                  </div>
                  
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">
                      {ui("Can't scan? Enter this code manually:")}
                    </Label>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 p-2 bg-muted rounded text-xs font-mono break-all">
                        {secret}
                      </code>
                      <Button 
                        variant="outline" 
                        size="icon"
                        onClick={copySecret}
                      >
                        {copiedSecret ? (
                          <Check className="w-4 h-4 text-success" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </Button>
                    </div>
                  </div>

                  <Button 
                    onClick={() => setStep('verify')} 
                    className="w-full"
                  >
                    {ui('Continue')}
                  </Button>
                </>
              )}
            </>
          )}

          {/* Verify Step */}
          {step === 'verify' && (
            <>
              <div className="space-y-2">
                <Label htmlFor="verification-code">{ui('Verification Code')}</Label>
                <Input
                  id="verification-code"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  placeholder="000000"
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, ''))}
                  className="text-center text-2xl tracking-widest font-mono"
                  autoFocus
                />
              </div>

              <div className="flex gap-2">
                <Button 
                  variant="outline" 
                  onClick={() => setStep('qr')}
                  className="flex-1"
                >
                  {ui('Back')}
                </Button>
                <Button 
                  onClick={handleVerify}
                  disabled={verificationCode.length !== 6 || isProcessing}
                  className="flex-1"
                >
                  {isProcessing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    ui('Verify')
                  )}
                </Button>
              </div>
            </>
          )}

          {/* Backup Codes Step */}
          {step === 'backup' && (
            <>
              <div className="p-4 border border-warning/30 bg-warning/10 rounded-lg">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-warning flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium text-warning dark:text-warning">
                      {ui('Important: Save These Codes')}
                    </p>
                    <p className="text-sm text-muted-foreground mt-1">
                      {ui("If you lose access to your authenticator app, you'll need one of these backup codes to sign in.")}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 p-4 bg-muted rounded-lg">
                {backupCodes.map((code, index) => (
                  <code 
                    key={index} 
                    className="text-center py-1 px-2 bg-background rounded text-sm font-mono"
                  >
                    {code}
                  </code>
                ))}
              </div>

              <div className="flex gap-2">
                <Button 
                  variant="outline" 
                  onClick={copyBackupCodes}
                  className="flex-1"
                >
                  {copiedBackup ? (
                    <Check className="w-4 h-4 mr-2 text-success" />
                  ) : (
                    <Copy className="w-4 h-4 mr-2" />
                  )}
                  {ui('Copy')}
                </Button>
                <Button 
                  variant="outline" 
                  onClick={downloadBackupCodes}
                  className="flex-1"
                >
                  <Download className="w-4 h-4 mr-2" />
                  {ui('Download')}
                </Button>
              </div>

              <Button onClick={handleComplete} className="w-full">
                <ShieldCheck className="w-4 h-4 mr-2" />
                {ui("I've Saved My Backup Codes")}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
