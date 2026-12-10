import { trialTerms } from '@/hooks/useTrialOffer';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Loader2, Mail, ArrowLeft, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api/client';
import { useToast } from '@/hooks/use-toast';

interface EmailVerificationPendingProps {
  email: string;
  french?: boolean;
  trialDays: number;
  onBack: () => void;
}

export function EmailVerificationPending({ email, onBack, trialDays, french = false }: EmailVerificationPendingProps) {
  const [isResending, setIsResending] = useState(false);
  const { toast } = useToast();

  const handleResendVerification = async () => {
    setIsResending(true);
    try {
      const { error } = await api.auth.resend({
        type: 'signup',
        email,
      });

      if (error) {
        toast({
          title: french ? 'Erreur' : 'Error',
          description: error.message,
          variant: 'destructive',
        });
      } else {
        toast({
          title: french ? 'Courriel envoyé' : 'Email Sent',
          description: french ? 'Un nouveau courriel de confirmation a été envoyé.' : 'A new verification email has been sent.',
        });
      }
    } finally {
      setIsResending(false);
    }
  };

  return (
    <div className="auth-canvas flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-md space-y-8 animate-fade-in">
        <div className="text-center">
          <div className="w-16 h-16 rounded-2xl bg-primary flex items-center justify-center mx-auto mb-4 shadow-lg">
            <Mail className="w-8 h-8 text-primary-foreground" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">{french ? 'Confirmez votre adresse courriel' : 'Verify Your Email'}</h1>
          <p className="text-muted-foreground mt-2">
            {french ? 'Nous avons envoyé un courriel de confirmation à' : "We've sent a verification email to"}
          </p>
          <p className="font-medium text-foreground mt-1">{email}</p>
        </div>

        <div className="auth-panel space-y-4">
          <p className="text-sm text-muted-foreground text-center">
            {french ? 'Cliquez sur le lien dans le courriel pour confirmer votre compte. Pensez à vérifier vos courriels indésirables.' : "Click the link in the email to verify your account. If you don't see it, check your spam folder."}
          </p>

          {trialDays > 0 && <p className="text-sm text-muted-foreground text-center">{french ? 'Connectez-vous ensuite pour choisir un forfait. ' : 'Then sign in to choose a plan. '}{trialTerms(trialDays, french)}</p>}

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
            {french ? 'Renvoyer le courriel de confirmation' : 'Resend Verification Email'}
          </Button>

          <Button
            variant="ghost"
            className="w-full"
            onClick={onBack}
          >
            <ArrowLeft className="w-4 h-4 mr-2" />
            {french ? 'Retour à la connexion' : 'Back to Sign In'}
          </Button>
        </div>
      </div>
    </div>
  );
}
