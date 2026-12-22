import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Loader2, Mail, ArrowLeft, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api/client';
import { useToast } from '@/hooks/use-toast';
import { AuthLogo } from './AuthLogo';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { authProblemText } from '@/lib/authProblem';

interface EmailVerificationPendingProps {
  email: string;
  onBack: () => void;
}

export function EmailVerificationPending({ email, onBack }: EmailVerificationPendingProps) {
  const [isResending, setIsResending] = useState(false);
  const { toast } = useToast();
  const ui = useUiTranslation();

  const handleResendVerification = async () => {
    setIsResending(true);
    try {
      const { error } = await api.auth.resend({
        type: 'signup',
        email,
      });

      if (error) {
        toast({
          title: ui('Error'),
          description: authProblemText(error, ui),
          variant: 'destructive',
        });
      } else {
        toast({
          title: ui('Email Sent'),
          description: ui('A new verification email has been sent.'),
        });
      }
    } finally {
      setIsResending(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md space-y-8 animate-fade-in">
        <div className="text-center">
          <div className="w-16 h-16 rounded-2xl bg-primary flex items-center justify-center mx-auto mb-4 shadow-lg">
            <Mail className="w-8 h-8 text-primary-foreground" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">{ui("Verify Your Email")}</h1>
          <p className="text-muted-foreground mt-2">{ui("We've sent a verification email to")}</p>
          <p className="font-medium text-foreground mt-1" translate="no">{email}</p>
        </div>

        <div className="bg-card border border-border rounded-xl p-6 shadow-card space-y-4">
          <p className="text-sm text-muted-foreground text-center">
            {ui("Click the link in the email to verify your account. If you don't see it, check your spam folder.")}
          </p>

          <Button
            variant="outline"
            className="w-full"
            onClick={handleResendVerification}
            disabled={isResending}
          >
            {isResending ? (
              <Loader2 className="w-4 h-4 animate-spin mr-2" />
            ) : (
              <RefreshCw className="w-4 h-4 mr-2" />
            )}
            {ui("Resend Verification Email")}
          </Button>

          <Button
            variant="ghost"
            className="w-full"
            onClick={onBack}
          >
            <ArrowLeft className="w-4 h-4 mr-2" />
            {ui("Back to Sign In")}
          </Button>
        </div>
      </div>
    </div>
  );
}
