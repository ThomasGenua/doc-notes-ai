import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Mail, Loader2, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

interface MagicLinkButtonProps {
  email?: string;
  onEmailSent?: (email: string) => void;
}

export function MagicLinkButton({ email: initialEmail = '', onEmailSent }: MagicLinkButtonProps) {
  const [showEmailInput, setShowEmailInput] = useState(false);
  const [email, setEmail] = useState(initialEmail);
  const [isLoading, setIsLoading] = useState(false);
  const [isSent, setIsSent] = useState(false);

  const handleSendMagicLink = async () => {
    if (!email.trim()) {
      toast.error('Please enter your email address');
      return;
    }

    setIsLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: {
          emailRedirectTo: `${window.location.origin}/app`,
        },
      });

      if (error) {
        toast.error(error.message);
      } else {
        setIsSent(true);
        toast.success('Magic link sent! Check your inbox.');
        onEmailSent?.(email);
      }
    } finally {
      setIsLoading(false);
    }
  };

  if (isSent) {
    return (
      <div className="text-center py-4 px-6 bg-primary/5 rounded-lg border border-primary/20">
        <CheckCircle2 className="w-8 h-8 text-primary mx-auto mb-2" />
        <p className="text-sm font-medium text-foreground">Magic link sent!</p>
        <p className="text-xs text-muted-foreground mt-1">
          Check your inbox at <strong>{email}</strong>
        </p>
        <Button
          variant="link"
          size="sm"
          onClick={() => {
            setIsSent(false);
            setEmail('');
            setShowEmailInput(false);
          }}
          className="mt-2"
        >
          Send to a different email
        </Button>
      </div>
    );
  }

  if (showEmailInput) {
    return (
      <div className="space-y-3 p-4 bg-accent/30 rounded-lg border border-border">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={() => setShowEmailInput(false)}
          >
            <ArrowLeft className="w-4 h-4" />
          </Button>
          <span className="text-sm font-medium">Sign in with email link</span>
        </div>
        
        <div className="space-y-2">
          <Label htmlFor="magic-link-email" className="text-xs">
            Enter your email address
          </Label>
          <Input
            id="magic-link-email"
            type="email"
            placeholder="doctor@hospital.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSendMagicLink()}
            autoFocus
          />
        </div>
        
        <Button
          variant="medical"
          className="w-full"
          onClick={handleSendMagicLink}
          disabled={isLoading || !email.trim()}
        >
          {isLoading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <>
              <Mail className="w-4 h-4 mr-2" />
              Send Magic Link
            </>
          )}
        </Button>
        
        <p className="text-xs text-muted-foreground text-center">
          We'll send you a link to sign in without a password
        </p>
      </div>
    );
  }

  return (
    <Button
      variant="outline"
      className="w-full"
      onClick={() => setShowEmailInput(true)}
    >
      <Mail className="w-4 h-4 mr-2" />
      Sign in with Email Link
    </Button>
  );
}
