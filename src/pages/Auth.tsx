import { publicSelection } from '@/lib/publicRegion';
import { useState, useEffect, useRef } from 'react';
import { Helmet } from "react-helmet-async";
import { Navigate, Link, useSearchParams, useNavigate } from 'react-router-dom';
import { browserRegion, resourceRegion } from '@/lib/workspaceRegion';
import { useAuth, type Country } from '@/hooks/useAuth';
import { useDemoMode } from '@/hooks/useDemoMode';
import { DemoExplainer } from '@/components/DemoExplainer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { Stethoscope, Loader2, ArrowLeft, Play, Check, ConciergeBell } from 'lucide-react';
import { supabase, usingApiServer } from '@/integrations/supabase/client';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { GoogleSignInButton } from '@/components/auth/GoogleSignInButton';
import { TermsCheckbox } from '@/components/auth/TermsCheckbox';
import { EmailVerificationPending } from '@/components/auth/EmailVerificationPending';
import { PasswordStrengthIndicator } from '@/components/auth/PasswordStrengthIndicator';
import { MagicLinkButton } from '@/components/auth/MagicLinkButton';
import { TwoFactorVerify } from '@/components/auth/TwoFactorVerify';
import { validatePassword, passwordProblemText, PASSWORD_MIN_LENGTH } from '@/lib/passwordPolicy';
import { pendingInvitationId } from '@/lib/pendingInvitation';
import { sessionEnd } from '@/lib/signOutDestination';
import { authProblemText, type AuthProblem } from '@/lib/authProblem';
import { LanguageToggle } from '@/components/LanguageToggle';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { publicSiteUrl } from '@/lib/publicSite';
import { fetchAuthProviders } from '@/lib/api/client';
import type { Translate } from '@/lib/uiMessages';
import { PROVINCES } from '@/lib/provinces';
import { AccountAccessSummary } from '@/components/public/AccountAccessSummary';

type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset-sent' | 'update-password' | 'password-updated' | 'verify-email' | 'verify-2fa';

// The standalone server (server/src/email/mailer.ts) links back here with
// ?mode=verify|reset|magic&token=..., a one-time token that must be POSTed to
// a specific endpoint to be consumed. That's a deliberate difference from
// GoTrue, which resolved these links itself and redirected back with a
// session already embedded in the URL fragment for supabase-js to pick up
// automatically — no application code ever had to touch a raw token. Under
// the API server there is no such redirect step, so these three fetches are
// what "click the link in the email" actually does now.
const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';

/**
 * Why a Google sign-in came back to this page, from the `?error=` the OAuth
 * callback (server/src/auth/oauth.ts) redirects with. The page used to ignore
 * the parameter, so a failed Google sign-in just showed the form again.
 */
function googleSignInError(code: string, ui: Translate): string {
  switch (code) {
    case 'access_denied':
      return ui('Google sign-in was cancelled.');
    case 'not_configured':
      return ui('Google sign-in is not available on this server. Sign in with your email and password.');
    case 'email_unverified':
    case 'no_email':
      return ui('Google has not verified the email address on that account, so it cannot be used to sign in here.');
    case 'invalid_state':
    case 'missing_code':
      return ui('That Google sign-in could not be completed. Start it again from this page.');
    default:
      return ui('Google sign-in failed. Try again, or sign in with your email and password.');
  }
}

export default function Auth() {
  return <><div className="border-b bg-background p-3"><div className="mx-auto max-w-md"><LanguageToggle showNotice /></div></div><AuthForm /></>;
}

function suggestedAccountCountry(hint: ReturnType<typeof browserRegion>): Country | '' {
  return hint === 'international' || !hint ? '' : hint;
}

function AuthForm() {
  const ui = useUiTranslation();
  const { user, loading, signIn, signUp, verifyTwoFactor, signOut } = useAuth();
  const { enterDemoMode } = useDemoMode();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialMode = searchParams.get('mode') === 'signup' ? 'signup' : 'signin';
  // Where a sign-in ends up. Named destinations besides the app, not a path
  // from the address bar: the administrator's console and the front desk send
  // their signed-out visitors here with next=admin or next=front-desk, and get
  // them back.
  const next = searchParams.get('next');
  const afterSignIn = next === 'mobile-transfer' ? '/mobile-transfer' : next === 'admin' ? '/admin' : next === 'front-desk' ? '/front-desk' : '/app';
  // Office staff arrive from the front desk, usually from their clinic's
  // invitation link: not a clinician's sign-up, and no clinician's plan.
  const forStaff = next === 'front-desk';
  // A colleague's invitation link was opened before signing in; it is kept until
  // the dashboard (lib/pendingInvitation). It works for one address only, and
  // this is the page where that address is chosen.
  const [invited] = useState(() => !forStaff && pendingInvitationId() !== null);
  // Why the last session here ended, when nobody asked for it to.
  const [ended] = useState(() => sessionEnd(searchParams.get('ended')));
  const channel = forStaff ? null : searchParams.get('partner');
  const [partner, setPartner] = useState<{ code: string; name: string; sso: boolean } | null>(null);
  useEffect(() => {
    setPartner(null);
    if (!channel || !/^[a-z][a-z0-9-]{1,39}$/.test(channel)) return;
    const request = new AbortController();
    void fetch(API_URL + '/partners/channel/' + channel, { signal: request.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (!request.signal.aborted && data?.code === channel) setPartner(data); })
      .catch(() => undefined);
    return () => request.abort();
  }, [channel]);
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Set once signIn() reports the password was correct but a second factor is
  // still owed. Independent of `user`/`session` on purpose: unlike the old
  // Supabase flow, no session exists yet at this point, so there is nothing
  // for `user` to gate on until verifyTwoFactor() below actually succeeds.
  // `pendingToken: null` means the server is holding it in an httpOnly cookie,
  // which is how the OAuth callback hands it over — a redirect has nowhere else
  // to put it that is not the URL. Password and magic-link sign-in carry the
  // token here in hand.
  const [pendingTwoFactor, setPendingTwoFactor] =
    useState<{ pendingToken: string | null } | null>(null);
  // Stashed from ?mode=reset&token=... so the update-password form below can
  // submit it alongside the new password — password-reset/confirm needs both
  // at once, unlike GoTrue's flow where the token was already exchanged for a
  // session before this form ever rendered.
  const [resetToken, setResetToken] = useState<string | null>(null);
  // This page was opened from a password link. Read before the first render, so
  // that being signed in cannot redirect away before the link has been looked at.
  const [fromResetLink] = useState(() => searchParams.get('mode') === 'reset' && Boolean(searchParams.get('token')));
  // Why the last attempt to set a password from the link was refused. Kept on
  // the page, beside the way to get another link, rather than in a toast.
  const [resetProblem, setResetProblem] = useState<string | null>(null);
  const initialMarket = useRef(publicSelection());
  const countryChosen = useRef(initialMarket.current !== 'auto');
  const [formData, setFormData] = useState(() => ({
    email: '',
    password: '',
    confirmPassword: '',
    fullName: '',
    country: suggestedAccountCountry(initialMarket.current === 'auto' ? browserRegion() : initialMarket.current),
    province: '',
    acceptedTerms: false,
  }));
  // Offered only once the server says it can finish one. Shown unconditionally,
  // it sent clinicians on a server without Google configured to a bare JSON 503.
  const [googleAvailable, setGoogleAvailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchAuthProviders().then(({ data }) => {
      if (cancelled) return;
      setGoogleAvailable(data?.google === true);
      const hint = resourceRegion(data?.signInCountry);
      if (hint && !countryChosen.current) setFormData(previous => ({ ...previous, country: suggestedAccountCountry(hint) }));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // A Google sign-in that failed comes back here with ?error=<code>. Said
  // once, then taken out of the address so a reload does not say it again.
  const oauthError = searchParams.get('error');
  useEffect(() => {
    if (!oauthError) return;
    toast({ title: ui('Google Sign-In Failed'), description: googleSignInError(oauthError, ui), variant: 'destructive' });
    const next = new URLSearchParams(searchParams);
    next.delete('error');
    setSearchParams(next, { replace: true });
    // Only when the parameter itself appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oauthError]);

  const handleTryDemo = () => {
    enterDemoMode();
    navigate('/app');
  };

  // Sync mode with URL param changes and detect password recovery
  useEffect(() => {
    const modeParam = searchParams.get('mode');
    if (modeParam === 'signup') {
      setMode('signup');
    } else if (modeParam === 'verify-2fa') {
      // Where the OAuth callback sends an account that owes a second factor.
      // The pending token is deliberately NOT in this URL — the server set it
      // as an httpOnly cookie on the same response — so there is nothing to
      // read here beyond the fact that a code is owed.
      setPendingTwoFactor({ pendingToken: null });
    }

    // Listen for password recovery event
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setMode('update-password');
      }
    });

    // Braces matter: unsubscribe() returns a boolean and an effect cleanup must
    // return void, so the call's value is discarded rather than returned.
    return () => {
      subscription.unsubscribe();
    };
  }, [searchParams]);

  // The API server has no redirect-back-with-session step, so a click on the
  // verify/reset/magic-link email needs to be turned into a request here.
  // GoTrue's own hosted verify endpoint made this unnecessary on the Supabase
  // path — it resolved the token itself and redirected back with a session
  // already in the URL fragment, which is what the effect above still relies
  // on for that path. This is intentionally separate rather than folded into
  // it, since only one of the two paths ever applies for a given deployment.
  useEffect(() => {
    if (!usingApiServer) return;
    const modeParam = searchParams.get('mode');
    const token = searchParams.get('token');
    if (!token) return;
    // Out of the address bar once read. Each is single-use: left there, a
    // reload spent it again and told a clinician whose address had just been
    // verified that verification failed — and it stayed in the history.
    setSearchParams(new URLSearchParams(), { replace: true });

    if (modeParam === 'verify') {
      fetch(`${API_URL}/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
        .then(async (res) => {
          if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Verification failed');
          toast({ title: ui('Email Verified'), description: ui('You can now sign in.') });
          setMode('signin');
        })
        .catch((err) => {
          toast({ title: ui('Verification Failed'), description: err.message, variant: 'destructive' });
          setMode('signin');
        });
    } else if (modeParam === 'reset') {
      // Just stash it — handleUpdatePassword sends it together with the new
      // password once the user submits the form below.
      setResetToken(token);
      setMode('update-password');
    } else if (modeParam === 'magic') {
      fetch(`${API_URL}/auth/magic-link/consume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ token }),
      })
        .then(async (res) => {
          const body = await res.json().catch(() => null);
          if (!res.ok) throw Object.assign(new Error(body?.error ?? 'Sign-in link refused'), { code: body?.code ?? 'invalid_token', status: res.status });
          if (body?.passwordCleared) {
            toast({
              title: ui('Email address verified'),
              description: ui('A password set on this account before the address was verified has been removed, because anyone could have set it. To sign in with a password, use “Forgot password?”.'),
            });
          }
          // Clicking a link sent to the address on file is one factor. An
          // account with 2FA enrolled gets a pending token here instead of a
          // session, exactly as it would from /auth/login.
          if (body?.requiresTwoFactor) {
            setPendingTwoFactor({ pendingToken: body.pendingToken });
            return;
          }
          // Hands the already-issued access token to the client adapter so it
          // hydrates the in-memory session and fires SIGNED_IN, exactly as a
          // normal login does — the token exchange already happened above.
          await supabase.auth.setSession({ access_token: body.accessToken, refresh_token: '' });
          navigate('/app');
        })
        .catch((err: AuthProblem) => {
          toast({ title: ui('Sign In Failed'), description: authProblemText(err, ui), variant: 'destructive' });
          setMode('signin');
        });
    }
    // Only ever act on the token once per link click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (formData.password !== formData.confirmPassword) {
      toast({
        title: ui('Passwords do not match'),
        description: ui('Please make sure your passwords match.'),
        variant: 'destructive',
      });
      return;
    }

    const passwordError = validatePassword(formData.password);
    if (passwordError) {
      toast({
        title: ui('Password too weak'),
        description: passwordProblemText(passwordError, ui),
        variant: 'destructive',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      // supabase.auth.updateUser() needs an existing session — the one GoTrue
      // would have already established by the time this form renders. The API
      // server never establishes one for this flow (verifyEmail/resetPassword
      // return no session — see server/src/auth/routes.ts), so the reset token
      // stashed from the URL is sent directly instead, alongside the new
      // password, to the one endpoint that actually consumes it.
      if (usingApiServer && resetToken) {
        const res = await fetch(`${API_URL}/auth/password-reset/confirm`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: resetToken, password: formData.password }),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setResetProblem(body?.code === 'invalid_token' || !body?.error ? ui('This link is invalid or has expired.') : body.error);
        } else {
          setResetToken(null);
          setMode('password-updated');
          toast({
            title: ui('Password Updated'),
            description: ui('Your password has been successfully updated.'),
          });
        }
        return;
      }

      const { error } = await supabase.auth.updateUser({ password: formData.password });

      if (error) {
        toast({
          title: ui('Error'),
          description: error.message,
          variant: 'destructive',
        });
      } else {
        setMode('password-updated');
        toast({
          title: ui('Password Updated'),
          description: ui('Your password has been successfully updated.'),
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // The second half of a 2FA sign-in: exchanges the pending token signIn()
  // returned, plus the code from the form, for a real session. Unlike the old
  // flow this cannot be bypassed by not calling it — no session exists until
  // this succeeds, so there is nothing for the rest of the app to read.
  const handle2FAVerify = async (code: string): Promise<{ success: boolean; error?: string }> => {
    if (!pendingTwoFactor) return { success: false, error: ui('This sign-in has expired. Sign in again.') };

    const { error } = await verifyTwoFactor(pendingTwoFactor.pendingToken, code);
    if (error) return { success: false, error: authProblemText(error, ui) };

    setPendingTwoFactor(null);
    navigate(afterSignIn);
    return { success: true };
  };

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  // Password verified, second factor still owed. No session exists yet — see
  // pendingTwoFactor's declaration — so this is checked ahead of and
  // independently of `user`.
  if (pendingTwoFactor) {
    return (
      <TwoFactorVerify
        onVerify={handle2FAVerify}
        onBack={() => setPendingTwoFactor(null)}
        isProcessing={isSubmitting}
      />
    );
  }

  // Not while a password link is being used. Whoever opened it may be at a
  // computer a colleague is signed in on: they were sent to the colleague's
  // dashboard, and the link was gone from the address bar.
  if (user && !(fromResetLink && mode !== 'signin')) {
    return <Navigate to={afterSignIn} replace />;
  }

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.email.trim()) {
      toast({
        title: ui('Email Required'),
        description: ui('Please enter your email address.'),
        variant: 'destructive',
      });
      return;
    }
    
    setIsSubmitting(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(formData.email, {
        redirectTo: `${window.location.origin}/auth`,
      });
      
      if (error) {
        toast({
          title: ui('Error'),
          description: authProblemText(error, ui),
          variant: 'destructive',
        });
      } else {
        setMode('reset-sent');
        toast({
          title: ui('Email Sent'),
          description: ui('Check your inbox for the password reset link.'),
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      if (mode === 'signup') {
        if (!formData.fullName.trim()) {
          toast({
            title: ui('Name Required'),
            description: ui('Please enter your full name.'),
            variant: 'destructive',
          });
          setIsSubmitting(false);
          return;
        }
        
        if (!formData.acceptedTerms) {
          toast({
            title: ui('Terms Required'),
            description: ui('Please accept the Terms of Service and Privacy Policy.'),
            variant: 'destructive',
          });
          setIsSubmitting(false);
          return;
        }

        const passwordError = validatePassword(formData.password);
        if (passwordError) {
          toast({
            title: ui('Password too weak'),
            description: passwordProblemText(passwordError, ui),
            variant: 'destructive',
          });
          setIsSubmitting(false);
          return;
        }

        if (!formData.country) {
          toast({ title: ui('Select your practice country'), variant: 'destructive' });
          setIsSubmitting(false);
          return;
        }
        const args = [formData.email, formData.password, formData.fullName, formData.country, formData.province] as const;
        const { error } = partner && partner.code === channel ? await signUp(...args, partner.code) : await signUp(...args);
        if (error) {
          toast({
            title: ui('Sign Up Failed'),
            description: authProblemText(error, ui),
            variant: 'destructive',
          });
        } else {
          // Show email verification pending screen
          setMode('verify-email');
          toast({
            title: ui('Account Created'),
            description: ui('Please check your email to verify your account.'),
          });
        }
      } else {
        const { error, requiresTwoFactor, pendingToken } = await signIn(formData.email, formData.password);
        if (error) {
          // By the server's code, not its wording: this matched the text
          // 'Email not confirmed', which the server never sends, so an
          // unverified clinician never reached "Resend verification email".
          if (error.code === 'email_unconfirmed') {
            setMode('verify-email');
            toast({
              title: ui('Email Not Verified'),
              description: ui('Please verify your email before signing in.'),
              variant: 'destructive',
            });
          } else {
            toast({
              title: ui('Sign In Failed'),
              description: authProblemText(error, ui),
              variant: 'destructive',
            });
          }
        } else if (requiresTwoFactor && pendingToken) {
          setPendingTwoFactor({ pendingToken });
        }
        // Otherwise navigation happens automatically via the user check.
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Email verification pending screen
  if (mode === 'verify-email') {
    return (
      <EmailVerificationPending
        email={formData.email}
        onBack={() => setMode('signin')}
      />
    );
  }

  // Password updated confirmation
  if (mode === 'password-updated') {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-background p-4">
        <div className="w-full max-w-md space-y-8 animate-fade-in text-center">
          <div className="w-16 h-16 rounded-2xl bg-primary flex items-center justify-center mx-auto mb-4 shadow-lg">
            <Check className="w-8 h-8 text-primary-foreground" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">GPTDoc — {ui('Password Updated')}</h1>
          <p className="text-muted-foreground">{ui("Your password has been successfully changed. You can now sign in with your new password.")}</p>
          {user && (
            <p className="text-sm text-muted-foreground">
              {ui('This browser is signed in as {email}. Continuing signs that account out here.', { email: user.email })}
            </p>
          )}
          <Button
            variant="medical"
            onClick={() => { if (user) void signOut(); else setMode('signin'); }}
            className="mt-4"
          >{ui("Continue to Sign In")}</Button>
        </div>
      </div>
    );
  }

  // Update password form (after clicking email link)
  if (mode === 'update-password') {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-background p-4">
        <div className="w-full max-w-md space-y-8 animate-fade-in">
          <div className="text-center">
            <div className="w-16 h-16 rounded-2xl bg-primary flex items-center justify-center mx-auto mb-4 shadow-lg">
              <Stethoscope className="w-8 h-8 text-primary-foreground" />
            </div>
            <h1 className="text-2xl font-bold text-foreground">GPTDoc — {ui('Set New Password')}</h1>
            <p className="text-muted-foreground mt-2">{ui("Enter your new password below")}</p>
          </div>

          <form onSubmit={handleUpdatePassword} className="bg-card border border-border rounded-xl p-6 shadow-card space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-password">{ui("New Password")}</Label>
              <Input
                id="new-password"
                type="password"
                value={formData.password}
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                placeholder="••••••••"
                required
                minLength={PASSWORD_MIN_LENGTH}
              />
              <PasswordStrengthIndicator password={formData.password} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirm-password">{ui("Confirm New Password")}</Label>
              <Input
                id="confirm-password"
                type="password"
                value={formData.confirmPassword}
                onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
                placeholder="••••••••"
                required
                minLength={PASSWORD_MIN_LENGTH}
              />
            </div>

            {resetProblem && (
              <div role="alert" className="space-y-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                <p>{resetProblem}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => { setResetToken(null); setResetProblem(null); setMode('forgot'); }}
                >{ui('Send a new link')}</Button>
              </div>
            )}

            <Button type="submit" variant="medical" className="w-full min-h-11" disabled={isSubmitting}>
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                ui('Update Password')
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              onClick={() => { setResetToken(null); setResetProblem(null); setMode('signin'); }}
            >
              <ArrowLeft className="w-4 h-4 mr-2" />{ui('Back to Sign In')}</Button>
          </form>
        </div>
      </div>
    );
  }

  // Reset sent confirmation
  if (mode === 'reset-sent') {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-background p-4">
        <div className="w-full max-w-md space-y-8 animate-fade-in text-center">
          <div className="w-16 h-16 rounded-2xl bg-primary flex items-center justify-center mx-auto mb-4 shadow-lg">
            <Stethoscope className="w-8 h-8 text-primary-foreground" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">GPTDoc — {ui('Check Your Email')}</h1>
          <p className="text-muted-foreground">
            {ui('We sent a password reset link to:')} <strong translate="no">{formData.email}</strong>
          </p>
          <Button variant="outline" onClick={() => setMode('signin')} className="mt-4">
            <ArrowLeft className="w-4 h-4 mr-2" />{ui("Back to Sign In")}</Button>
        </div>
      </div>
    );
  }

  // Forgot password form
  if (mode === 'forgot') {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-background p-4">
        <div className="w-full max-w-md space-y-8 animate-fade-in">
          <div className="text-center">
            <div className="w-16 h-16 rounded-2xl bg-primary flex items-center justify-center mx-auto mb-4 shadow-lg">
              <Stethoscope className="w-8 h-8 text-primary-foreground" />
            </div>
            <h1 className="text-2xl font-bold text-foreground">GPTDoc — {ui('Reset Password')}</h1>
            <p className="text-muted-foreground mt-2">{ui("Enter your email to receive a reset link")}</p>
          </div>

          <form onSubmit={handleForgotPassword} className="bg-card border border-border rounded-xl p-6 shadow-card space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">{ui("Email")}</Label>
              <Input
                id="email"
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                placeholder="you@clinic.ca"
                required
              />
            </div>

            <Button type="submit" variant="medical" className="w-full min-h-11" disabled={isSubmitting}>
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                ui('Send Reset Link')
              )}
            </Button>
          </form>

          <p className="text-center text-sm text-muted-foreground">
            <button
              type="button"
              onClick={() => setMode('signin')}
              className="text-primary hover:underline font-medium flex items-center justify-center gap-1 mx-auto"
            >
              <ArrowLeft className="w-3 h-3" />{ui("Back to Sign In")}</button>
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      <Helmet>
        <title>{ui(mode === 'signup' ? 'Create Account' : 'Sign In')} — GPTDoc</title>
        <meta name="description" content="Sign in or create your GPTDoc clinician account. Try demo mode without credentials." />
        <link rel="canonical" href={publicSiteUrl('/auth')} />
        <meta property="og:title" content="Sign in — GPTDoc" />
        <meta property="og:url" content={publicSiteUrl('/auth')} />
      </Helmet>
      <div className="min-h-dvh flex items-center justify-center bg-background p-4 pt-safe pb-safe">
      <div className="w-full max-w-md space-y-6 animate-fade-in">
        {/* Back to Home */}
        <Link to="/" className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors">
          <ArrowLeft className="w-4 h-4" />{ui("Back to Home")}</Link>

        {/* Logo */}
        <div className="text-center">
          <div className="w-16 h-16 rounded-2xl bg-primary flex items-center justify-center mx-auto mb-4 shadow-lg">
            {forStaff ? <ConciergeBell className="w-8 h-8 text-primary-foreground" /> : <Stethoscope className="w-8 h-8 text-primary-foreground" />}
          </div>
          <h1 className="text-2xl font-bold text-foreground">GPTDoc — {forStaff
            ? ui(mode === 'signup' ? 'Office staff sign-up' : 'Office staff sign-in')
            : ui(mode === 'signup' ? 'Clinician Sign-Up' : 'Clinician Login')}</h1>
          <p className="text-muted-foreground mt-2">
            {forStaff
              ? ui(mode === 'signup' ? 'Use the email address your clinic’s invitation was sent to.' : 'Sign in to run your clinic’s front desk.')
              : ui(mode === 'signup' ? 'Create your clinician account' : 'Sign in to your account')}
          </p>
          {ended && mode === 'signin' && (
            <p role="status" className="mt-3 rounded-md border bg-card p-3 text-sm">
              {ui('You were signed out because this computer was not being used.')}
              {ended === 'idle-note' && <>{' '}{ui('The new note you were writing was kept. Sign in and open New Note to continue it.')}</>}
            </p>
          )}
          {invited && (
            <p role="status" className="mt-3 rounded-md border bg-card p-3 text-sm">
              {ui('Your clinic invitation is saved. Use the email address it was sent to, and you can answer it on your dashboard once you are set up.')}
            </p>
          )}
        </div>

        {/* Social Sign In */}
        {searchParams.has('partner_error') && <p role="alert">{ui('Partner sign-in failed. Check your linked account.')}</p>}
        {partner && partner.code === channel && (
          <section className="mb-4 space-y-2 rounded-xl border bg-card p-4 text-sm">
            <h2 className="font-semibold" translate="no">GPTDoc × {partner.name}</h2>
            <p>{ui('Partner registration may earn a software referral commission.')}</p>
            <details className="space-y-2 rounded-md bg-muted/50 p-3">
              <summary className="cursor-pointer font-medium">{ui('Clinic onboarding')} · {partner.name}</summary>
              <ol className="list-decimal space-y-1 pl-5">
                <li>{ui('Use your clinic email or approved partner sign-in.')}</li>
                <li>{ui('Confirm the clinic and billing destination with your administrator.')}</li>
                <li>{ui('Rehearse a fictional visit and check the signed receipt before live use.')}</li>
              </ol>
              <p>{ui('Registration does not authorize access to patient records or claim submission.')}</p>
            </details>
            <Link className="block text-primary underline" to="/practice">{ui('Try a fictional visit')}</Link>
            {partner.sso && <Button asChild variant="outline"><a href={API_URL + '/auth/partner/start?partner=' + partner.code}>
              {ui('Sign in through')} {partner.name}
            </a></Button>}
          </section>
        )}
        {googleAvailable && (
          <div className="space-y-3">
            <GoogleSignInButton />

            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-border" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-background px-2 text-muted-foreground">{ui("Or continue with email")}</span>
              </div>
            </div>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="bg-card border border-border rounded-xl p-6 shadow-card space-y-4">
          {mode === 'signup' && (
            <>
              <div className="space-y-2">
                <Label htmlFor="fullName">{ui("Full Name")}</Label>
                <Input
                  id="fullName"
                  type="text"
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  placeholder={ui('Your full name')}
                  required={mode === 'signup'}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="country">{ui("Country / Region")}</Label>
                <Select
                  value={formData.country}
                  onValueChange={(value: Country) => { countryChosen.current = true; setFormData({ ...formData, country: value }); }}
                >
                  <SelectTrigger id="country" className="w-full">
                    <SelectValue placeholder={ui('Select your country')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CA">
                      <div className="flex items-center gap-2">
                        <span className="text-lg">🇨🇦</span>
                        <span>{ui("Canada")}</span>
                      </div>
                    </SelectItem>
                    <SelectItem value="US">
                      <div className="flex items-center gap-2">
                        <span className="text-lg">🇺🇸</span>
                        <span>{ui("United States")}</span>
                      </div>
                    </SelectItem>
                    <SelectItem value="GB">🇬🇧 {ui("United Kingdom")}</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{ui("Confirm the country where you practice.")}</p>
              </div>
              {formData.country === 'CA' && (
                <div className="space-y-2">
                  <Label htmlFor="province">{ui('Province or territory')}</Label>
                  <Select value={formData.province} onValueChange={(value) => setFormData({ ...formData, province: value })}>
                    <SelectTrigger id="province" className="w-full"><SelectValue placeholder={ui("Optional")} /></SelectTrigger>
                    <SelectContent>
                      {PROVINCES.map((p) => <SelectItem key={p.code} value={p.code}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{ui('Used to suggest your provincial fee codes and licensing body.')}</p>
                </div>
              )}
            </>
          )}

          <div className="space-y-2">
            <Label htmlFor="email">{ui("Email")}</Label>
            <Input
              id="email"
              type="email"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              placeholder="you@clinic.ca"
              required
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">{ui("Password")}</Label>
              {mode === 'signin' && (
                <button
                  type="button"
                  onClick={() => setMode('forgot')}
                  className="text-xs text-primary hover:underline"
                >{ui("Forgot password?")}</button>
              )}
            </div>
            <Input
              id="password"
              type="password"
              value={formData.password}
              onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              placeholder="••••••••"
              required
              // Only enforce the new minimum on signup — existing accounts
              // may have shorter passwords and must still be able to sign in.
              minLength={mode === 'signup' ? PASSWORD_MIN_LENGTH : undefined}
            />
            {mode === 'signup' && (
              <PasswordStrengthIndicator password={formData.password} />
            )}
          </div>

          {/* Terms for Sign Up */}
          {mode === 'signup' && !forStaff && <AccountAccessSummary />}
          {mode === 'signup' && (
            <TermsCheckbox
              checked={formData.acceptedTerms}
              onCheckedChange={(checked) => setFormData({ ...formData, acceptedTerms: checked })}
            />
          )}

          <Button type="submit" variant="medical" className="w-full min-h-11" disabled={isSubmitting}>
            {isSubmitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : mode === 'signup' ? (
              ui('Create Account')
            ) : (
              ui('Sign In')
            )}
          </Button>
        </form>

        {/* Toggle */}
        <p className="text-center text-sm text-muted-foreground">
          {ui(mode === 'signup' ? 'Already have an account?' : "Don't have an account?")}{' '}
          <button
            type="button"
            onClick={() => setMode(mode === 'signup' ? 'signin' : 'signup')}
            className="text-primary hover:underline font-medium"
          >
            {ui(mode === 'signup' ? 'Sign In' : 'Sign Up')}
          </button>
        </p>

        {/* Demo Mode Option */}
        <div className="pt-4 border-t border-border space-y-3">
          {mode === 'signin' && (
            <MagicLinkButton email={formData.email} />
          )}
          
          <p className="text-center text-sm text-muted-foreground">{ui("Want to explore without an account?")}</p>
          <DemoExplainer compact />
          <p className="text-[11px] text-muted-foreground text-center">{ui("Demo data is fictional and never saved. Exit any time from the banner at the top of the app.")}</p>
          <Button 
            variant="outline" 
            className="w-full" 
            onClick={handleTryDemo}
          >
            <Play className="w-4 h-4 mr-2" />{ui("Try Live Demo")}</Button>

        </div>
      </div>
    </div>
    </>
  );
}
