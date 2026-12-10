import { PracticeSettingQuestion, type PracticeSetting } from '@/components/auth/PracticeSettingQuestion';
import { Children, cloneElement, isValidElement, useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Loader2, LockKeyhole } from 'lucide-react';
import { useAuth, type CountryCode } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LanguageToggle } from '@/components/LanguageToggle';
import { trialTerms, useTrialOffer } from '@/hooks/useTrialOffer';
import { useLanguage } from '@/hooks/useLanguage';
import type { AccountType } from '@/lib/accountCapabilities';
import { useToast } from '@/hooks/use-toast';
import { TermsCheckbox } from '@/components/auth/TermsCheckbox';
import { RememberMeCheckbox } from '@/components/auth/RememberMeCheckbox';
import { TwoFactorVerify } from '@/components/auth/TwoFactorVerify';
import { EmailVerificationPending } from '@/components/auth/EmailVerificationPending';
import { PasswordStrengthIndicator } from '@/components/auth/PasswordStrengthIndicator';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { validatePassword, PASSWORD_MIN_LENGTH } from '@/lib/passwordPolicy';
import { publicSiteUrl } from '@/lib/publicSite';
import { api } from '@/lib/api/client';
import { SignalArt } from '@/components/SignalArt';
import { Brand } from '@/components/Brand';

type Mode = 'signin' | 'signup' | 'forgot' | 'reset-sent' | 'update-password' | 'password-updated' | 'verify-email';
const selectClass = 'min-h-11 w-full min-w-0 rounded-xl border border-input bg-card px-3 text-sm';
const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
type Jurisdiction = { code: string; name: string; authority?: string };
const COUNTRIES: Array<{ code: CountryCode; name: string; regionLabel: string }> = [
  { code: 'CA', name: 'Canada', regionLabel: 'Province or territory' },
  { code: 'GB', name: 'United Kingdom', regionLabel: 'Nation' },
  { code: 'US', name: 'United States', regionLabel: 'State or territory' },
];
const CANADIAN_JURISDICTIONS: Jurisdiction[] = [
  { code: 'AB', name: 'Alberta', authority: 'College of Physicians & Surgeons of Alberta' },
  { code: 'BC', name: 'British Columbia', authority: 'College of Physicians and Surgeons of BC' },
  { code: 'MB', name: 'Manitoba', authority: 'College of Physicians & Surgeons of Manitoba' },
  { code: 'NB', name: 'New Brunswick', authority: 'College of Physicians and Surgeons of New Brunswick' },
  { code: 'NL', name: 'Newfoundland and Labrador', authority: 'College of Physicians and Surgeons of Newfoundland and Labrador' },
  { code: 'NS', name: 'Nova Scotia', authority: 'College of Physicians and Surgeons of Nova Scotia' },
  { code: 'NT', name: 'Northwest Territories', authority: 'College and Association of Nurses of the Northwest Territories and Nunavut' },
  { code: 'NU', name: 'Nunavut', authority: 'Government of Nunavut professional licensing' },
  { code: 'ON', name: 'Ontario', authority: 'College of Physicians and Surgeons of Ontario' },
  { code: 'PE', name: 'Prince Edward Island', authority: 'College of Physicians and Surgeons of PEI' },
  { code: 'QC', name: 'Quebec', authority: 'Collège des médecins du Québec' },
  { code: 'SK', name: 'Saskatchewan', authority: 'College of Physicians and Surgeons of Saskatchewan' },
  { code: 'YT', name: 'Yukon', authority: 'Yukon Medical Council' },
];
const UK_JURISDICTIONS: Jurisdiction[] = ['England', 'Scotland', 'Wales', 'Northern Ireland'].map(name => ({ code: name, name, authority: 'General Medical Council' }));
const US_JURISDICTIONS: Jurisdiction[] = [
  ['AL','Alabama'],['AK','Alaska'],['AZ','Arizona'],['AR','Arkansas'],['CA','California'],['CO','Colorado'],['CT','Connecticut'],['DE','Delaware'],['DC','District of Columbia'],['FL','Florida'],['GA','Georgia'],['HI','Hawaii'],['ID','Idaho'],['IL','Illinois'],['IN','Indiana'],['IA','Iowa'],['KS','Kansas'],['KY','Kentucky'],['LA','Louisiana'],['ME','Maine'],['MD','Maryland'],['MA','Massachusetts'],['MI','Michigan'],['MN','Minnesota'],['MS','Mississippi'],['MO','Missouri'],['MT','Montana'],['NE','Nebraska'],['NV','Nevada'],['NH','New Hampshire'],['NJ','New Jersey'],['NM','New Mexico'],['NY','New York'],['NC','North Carolina'],['ND','North Dakota'],['OH','Ohio'],['OK','Oklahoma'],['OR','Oregon'],['PA','Pennsylvania'],['PR','Puerto Rico'],['RI','Rhode Island'],['SC','South Carolina'],['SD','South Dakota'],['TN','Tennessee'],['TX','Texas'],['UT','Utah'],['VT','Vermont'],['VA','Virginia'],['WA','Washington'],['WV','West Virginia'],['WI','Wisconsin'],['WY','Wyoming'],
].map(([code, name]) => ({ code, name }));

const JURISDICTIONS: Record<CountryCode, Jurisdiction[]> = {
  CA: CANADIAN_JURISDICTIONS,
  GB: UK_JURISDICTIONS,
  US: US_JURISDICTIONS,
};

export default function Auth() {
  const { user, loading, signIn, signUp, verifyTwoFactor } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const { language } = useLanguage();
  const fr = language === 'fr';
  const [accountType, setAccountType] = useState<AccountType>(params.get('type') === 'admin_staff' ? 'admin_staff' : 'doctor');
  const isDoctor = accountType === 'doctor';
  const [mode, setMode] = useState<Mode>(params.get('mode') === 'signup' ? 'signup' : 'signin');
  const trialDays = useTrialOffer(mode === 'signup' || mode === 'verify-email');
  const [busy, setBusy] = useState(false);
  const [resetToken, setResetToken] = useState<string | null>(null);
  // Set once signIn() reports the password was correct but a second factor is
  // still owed. No session exists yet; verifyTwoFactor() creates it. The
  // "remember me" choice is carried so the session persists the same way.
  const [pendingTwoFactor, setPendingTwoFactor] = useState<{ pendingToken: string; remember: boolean } | null>(null);
  const [form, setForm] = useState({ email: '', password: '', confirmPassword: '', fullName: '', jobTitle: '', organizationName: '', country: 'CA' as CountryCode, region: 'ON', licensingAuthority: CANADIAN_JURISDICTIONS[8].authority ?? '', licenseNumber: '', specialty: '', terms: false, remember: false, practiceSetting: '' as PracticeSetting, privacyOfficerApproval: false });

  useEffect(() => {
    try {
      const notice = sessionStorage.getItem('gptdoc_auth_notice');
      if (notice) {
        sessionStorage.removeItem('gptdoc_auth_notice');
        toast({ title: 'Account access paused', description: notice, variant: 'destructive' });
      }
    } catch {
      // Storage may be unavailable; authentication itself still works.
    }
    const requested = params.get('mode'); const token = params.get('token');
    if (requested === 'signup') {
      setMode('signup');
      const type = params.get('type');
      if (type === 'doctor' || type === 'admin_staff') setAccountType(type);
    }
    if (requested === 'reset' && token) { setResetToken(token); setMode('update-password'); }
    if (requested === 'verify' && token) {
      void fetch(`${API_URL}/auth/verify-email`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
        .then(async res => { if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Verification failed'); toast({ title: 'Email verified', description: 'You can now sign in.' }); setMode('signin'); })
        .catch(error => toast({ title: 'Verification failed', description: error.message, variant: 'destructive' }));
    }
  }, [params, toast]);

  if (loading) return <div className="flex min-h-dvh items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  if (user) return <Navigate to={user.platformRole === 'superadmin' ? '/admin' : '/app'} replace />;

  // After a correct password (and, with two-factor on, a correct code): go
  // where the clinician was heading.
  const finishSignIn = async () => {
    const { data: { session: nextSession } } = await api.auth.getSession();
    const isSuperadmin = nextSession?.user?.platformRole === 'superadmin';
    const requested = (location.state as { returnTo?: unknown } | null)?.returnTo;
    const safeReturn = typeof requested === 'string' && requested.startsWith('/') && !requested.startsWith('//')
      ? requested
      : null;
    const returnTo = isSuperadmin
      ? (safeReturn?.startsWith('/admin') ? safeReturn : '/admin')
      : (safeReturn ?? '/app');
    navigate(returnTo, { replace: true });
  };

  if (pendingTwoFactor) {
    const verify = async (code: string): Promise<{ success: boolean; error?: string }> => {
      setBusy(true);
      try {
        const { error } = await verifyTwoFactor(pendingTwoFactor.pendingToken, code, pendingTwoFactor.remember);
        if (error) return { success: false, error: error.message };
        setPendingTwoFactor(null);
        await finishSignIn();
        return { success: true };
      } finally {
        setBusy(false);
      }
    };
    return <TwoFactorVerify onVerify={verify} onBack={() => setPendingTwoFactor(null)} isProcessing={busy} />;
  }

  if (mode === 'verify-email') return <EmailVerificationPending french={fr} trialDays={trialDays} email={form.email} onBack={() => setMode('signin')} />;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true);
    try {
      if (mode === 'signup') {
        if (!form.fullName.trim()) throw new Error(fr ? 'Indiquez votre nom complet.' : 'Enter your full name.');
        if (!form.terms) throw new Error(fr ? 'Acceptez les conditions d’utilisation et la politique de confidentialité.' : 'Accept the Terms of Service and Privacy Policy to continue.');
        if (form.password !== form.confirmPassword) throw new Error(fr ? 'Les mots de passe ne correspondent pas.' : 'Passwords do not match.');
        const passwordError = validatePassword(form.password, fr ? 'fr' : 'en'); if (passwordError) throw new Error(passwordError);
        const common = { fullName: form.fullName, country: form.country };
        const submitAccount = () => {
          if (!isDoctor) return signUp(form.email, form.password, {
            ...common, accountType: 'admin_staff', jobTitle: form.jobTitle.trim() || undefined,
            organizationName: form.organizationName.trim() || undefined,
          });
          if (!form.licenseNumber.trim() || !form.licensingAuthority.trim() || !form.specialty.trim()) throw new Error(fr ? 'Complétez vos renseignements professionnels.' : 'Complete all professional information fields.');
          if (!form.practiceSetting) throw new Error(fr ? 'Choisissez votre milieu de pratique.' : 'Select your practice setting.');
          if (form.practiceSetting === 'institution_agent' && !form.privacyOfficerApproval) throw new Error(fr ? 'Confirmez l’autorisation de votre responsable de la confidentialité.' : 'Confirm Privacy Officer approval before recording.');
          return signUp(form.email, form.password, {
            ...common, accountType: 'doctor', region: form.region, licensingAuthority: form.licensingAuthority,
            licenseNumber: form.licenseNumber, specialty: form.specialty, practiceSetting: form.practiceSetting,
            privacyOfficerApproval: form.privacyOfficerApproval,
          });
        };
        const { error } = await submitAccount();
        if (error) throw error;
        setMode('verify-email');
        toast({ title: fr ? 'Compte créé' : 'Account created', description: fr ? 'Confirmez votre adresse courriel pour vous connecter.' : 'Verify your email to sign in.' });
      } else {
        const { error, requiresTwoFactor, pendingToken } = await signIn(form.email, form.password, form.remember); if (error) throw error;
        if (requiresTwoFactor && pendingToken) {
          setPendingTwoFactor({ pendingToken, remember: form.remember });
          return;
        }
        await finishSignIn();
      }
    } catch (error) {
      // signIn/signUp return a plain ApiError `{ message, code }`, not an Error.
      // Treating only Error instances as messages made invalid credentials look like
      // a generic "Sign in failed / Please try again." toast.
      const message =
        error instanceof Error
          ? error.message
          : typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string'
            ? (error as { message: string }).message
            : null;
      toast({
        title: message ?? (mode === 'signup' ? 'Sign up failed' : 'Sign in failed'),
        description: message ? undefined : 'Please try again.',
        variant: 'destructive',
      });
    }
    finally { setBusy(false); }
  };

  const sendReset = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true);
    try { await fetch(`${API_URL}/auth/password-reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: form.email }) }); setMode('reset-sent'); }
    finally { setBusy(false); }
  };

  const updatePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!resetToken || form.password !== form.confirmPassword) return toast({ title: 'Passwords do not match', variant: 'destructive' });
    const problem = validatePassword(form.password); if (problem) return toast({ title: problem, variant: 'destructive' });
    setBusy(true);
    try { const res = await fetch(`${API_URL}/auth/password-reset/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: resetToken, password: form.password }) }); if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Reset failed'); setMode('password-updated'); }
    catch (error) { toast({ title: 'Password reset failed', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const simpleMessage = mode === 'reset-sent' || mode === 'password-updated';
  return <>
    <Helmet>
      <title>{mode === 'signup' ? (fr ? 'Créer un compte' : 'Create account') : 'Sign in'} — GPTDoc</title>
      <meta name="description" content="Create or access your doctor or admin staff account in Canada, the United Kingdom, or the United States." />
      <link rel="canonical" href={publicSiteUrl('/auth')} />
    </Helmet>
    <main className="auth-canvas min-h-dvh px-4 py-5 sm:py-10 md:grid md:content-center">
      <div className="mx-auto w-full max-w-5xl">
        <Link to="/" className="mb-4 inline-flex min-h-10 items-center gap-2 rounded-full px-2 text-sm font-medium text-muted-foreground hover:text-primary">
          <ArrowLeft className="size-4" />{fr ? 'Accueil' : 'Back home'}
        </Link>
        <LanguageToggle className="ml-3" />
        <div className="grid items-start gap-4 md:grid-cols-[.82fr_1.18fr] md:gap-6">
          <header className="auth-banner">
            <SignalArt className="auth-art" />
            <Brand onDark className="relative" />
            <h1 className="relative mt-5 max-w-sm text-3xl font-semibold leading-tight sm:text-4xl">
              {mode === 'signup' ? (fr ? 'Créez votre compte' : 'Create your account') : mode === 'forgot' ? 'Reset your password' : simpleMessage ? 'Check your email' : mode === 'update-password' ? 'Choose a new password' : 'Sign in to GPTDoc'}
            </h1>
            {mode === 'signup' && <p className="relative mt-3 max-w-xs text-sm leading-6 text-[#d5e7da]">{fr ? 'Pour les médecins et le personnel administratif au Canada, au Royaume-Uni et aux États-Unis.' : 'For doctors and medical office staff in Canada, the UK, and the US.'}</p>}
          </header>
          <div className="min-w-0">
    {simpleMessage ? <div className="auth-panel text-center"><CheckCircle2 className="mx-auto h-10 w-10 text-primary" /><p className="mt-4 text-muted-foreground">{mode === 'reset-sent' ? 'If that account exists, a password reset link is on its way.' : 'Your password has been updated.'}</p><Button className="mt-6" onClick={() => setMode('signin')}>Continue to sign in</Button></div> :
    mode === 'forgot' ? <form onSubmit={sendReset} className="auth-panel space-y-4"><Field label="Email"><Input type="email" value={form.email} onChange={e => setForm({...form,email:e.target.value})} required /></Field><Button className="w-full" disabled={busy}>Send reset link</Button><button type="button" onClick={() => setMode('signin')} className="min-h-10 w-full text-sm font-medium text-primary">Back to sign in</button></form> :
    mode === 'update-password' ? <form onSubmit={updatePassword} className="auth-panel space-y-4"><Field label="New password"><PasswordInput value={form.password} onChange={e => setForm({...form,password:e.target.value})} minLength={PASSWORD_MIN_LENGTH} required autoComplete="new-password" toggleLabel="Show or hide new password" /><PasswordStrengthIndicator password={form.password} /></Field><Field label="Confirm password"><PasswordInput value={form.confirmPassword} onChange={e => setForm({...form,confirmPassword:e.target.value})} required autoComplete="new-password" toggleLabel="Show or hide confirm password" /></Field><Button className="w-full" disabled={busy}>Update password</Button></form> :
    <form onSubmit={submit} className="auth-panel space-y-4">
      {mode === 'signup' && <>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{fr ? 'Je suis…' : 'I am a…'}</legend>
          <div className="grid grid-cols-2 gap-1 rounded-2xl border bg-muted p-1">
            {(['doctor', 'admin_staff'] as const).map(type => (
              <label key={type} className="min-w-0 cursor-pointer">
                <input className="peer sr-only" type="radio" name="accountType" value={type}
                  checked={accountType === type} onChange={() => setAccountType(type)} />
                <span className="flex min-h-11 items-center justify-center rounded-xl px-2 text-center text-sm font-medium text-muted-foreground peer-checked:bg-card peer-checked:text-primary peer-checked:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                  {type === 'doctor' ? (fr ? 'Médecin' : 'Doctor') : (fr ? 'Personnel administratif' : 'Admin staff')}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={fr ? 'Nom complet' : 'Full legal name'}>
            <Input value={form.fullName} onChange={e => setForm({...form, fullName: e.target.value})} autoComplete="name" required />
          </Field>
          <Field label={fr ? 'Pays' : 'Country'}>
            <select className={selectClass} value={form.country} onChange={e => {
              const country = e.target.value as CountryCode;
              const first = JURISDICTIONS[country][0];
              setForm({...form, country, region: first.code, licensingAuthority: first.authority ?? ''});
            }}>
              {COUNTRIES.map(country => <option key={country.code} value={country.code}>
                {fr ? { CA: 'Canada', GB: 'Royaume-Uni', US: 'États-Unis' }[country.code] : country.name}
              </option>)}
            </select>
          </Field>
          {isDoctor ? <>
            <Field label={fr ? 'Spécialité' : 'Specialty'}>
              <Input value={form.specialty} onChange={e => setForm({...form, specialty: e.target.value})} required />
            </Field>
            <Field label={fr ? 'Province, État ou région' : COUNTRIES.find(c => c.code === form.country)?.regionLabel ?? 'Region'}>
              <select className={selectClass} value={form.region} onChange={e => {
                const region = e.target.value;
                const authority = JURISDICTIONS[form.country].find(item => item.code === region)?.authority;
                setForm({...form, region, licensingAuthority: authority ?? ''});
              }}>
                {JURISDICTIONS[form.country].map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
              </select>
            </Field>
            <Field label={fr ? 'Ordre ou organisme de réglementation' : 'Licensing authority / regulator'}>
              <Input value={form.licensingAuthority} onChange={e => setForm({...form, licensingAuthority: e.target.value})} required />
            </Field>
            <Field label={fr ? 'Numéro de permis ou d’inscription' : 'Medical licence or registration number'}>
              <Input value={form.licenseNumber} onChange={e => setForm({...form, licenseNumber: e.target.value})} autoComplete="off" required />
            </Field>
          </> : <>
            <Field label={fr ? 'Fonction (facultatif)' : 'Job title (optional)'}>
              <Input value={form.jobTitle} maxLength={160} autoComplete="organization-title" onChange={e => setForm({...form, jobTitle: e.target.value})} />
            </Field>
            <Field label={fr ? 'Clinique ou organisme (facultatif)' : 'Clinic or organisation (optional)'}>
              <Input value={form.organizationName} maxLength={240} autoComplete="organization" onChange={e => setForm({...form, organizationName: e.target.value})} />
            </Field>
          </>}
        </div>
      </>}
      <Field label={fr ? 'Courriel' : 'Email'}>
        <Input type="email" value={form.email} onChange={e => setForm({...form,email:e.target.value})} autoComplete="email" required />
      </Field>
      <Field label={fr ? 'Mot de passe' : 'Password'}>
        <PasswordInput value={form.password} toggleLabel={fr ? 'Afficher ou masquer le mot de passe' : 'Show or hide password'} onChange={e => setForm({...form,password:e.target.value})} minLength={PASSWORD_MIN_LENGTH} required autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} />
        {mode === 'signup' && <PasswordStrengthIndicator password={form.password} french={fr} />}
      </Field>
      {mode === 'signup' ? <>
        <Field label={fr ? 'Confirmer le mot de passe' : 'Confirm password'}>
          <PasswordInput value={form.confirmPassword} toggleLabel={fr ? 'Afficher ou masquer la confirmation' : 'Show or hide confirm password'} onChange={e => setForm({...form,confirmPassword:e.target.value})} required autoComplete="new-password" />
        </Field>
        {isDoctor && <PracticeSettingQuestion value={form.practiceSetting} approved={form.privacyOfficerApproval}
          onChange={practiceSetting => setForm(previous => ({ ...previous, practiceSetting }))}
          onApprovalChange={privacyOfficerApproval => setForm(previous => ({ ...previous, privacyOfficerApproval }))} />}
        {trialDays > 0 && <p className="text-sm text-muted-foreground">{trialTerms(trialDays, fr)}</p>}
        <TermsCheckbox checked={form.terms} onCheckedChange={terms => setForm({...form, terms})} />
        {isDoctor && <div className="flex gap-3 rounded-xl bg-primary/10 p-4 text-xs leading-5 text-muted-foreground">
          <LockKeyhole className="h-5 w-5 shrink-0 text-primary" />
          <p>{fr ? 'Nous vérifions vos titres professionnels. Vous pouvez utiliser votre abonnement pendant cet examen.' : 'We review your professional credentials. You can use your subscription while your verification is pending.'}</p>
        </div>}
      </> : <div className="flex items-center justify-between">
        <RememberMeCheckbox checked={form.remember} onCheckedChange={remember => setForm({...form,remember})} />
        <button type="button" onClick={() => setMode('forgot')} className="min-h-10 text-sm font-medium text-primary">Forgot password?</button>
      </div>}
      <Button className="w-full" disabled={busy}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : mode === 'signup' ? (fr ? 'Créer un compte' : 'Create account') : (fr ? 'Se connecter' : 'Sign in')}
      </Button>
    </form>}
    {!simpleMessage && mode !== 'forgot' && mode !== 'update-password' && <p className="mt-5 text-center text-sm text-muted-foreground">{mode === 'signup' ? (fr ? 'Vous avez déjà un compte?' : 'Already have an account?') : (fr ? 'Vous découvrez GPTDoc?' : 'New to GPTDoc?')} <button type="button" className="min-h-10 font-medium text-primary" onClick={() => setMode(mode === 'signup' ? 'signin' : 'signup')}>{mode === 'signup' ? (fr ? 'Se connecter' : 'Sign in') : (fr ? 'Créer un compte' : 'Create an account')}</button></p>}
          </div>
        </div>
      </div>
    </main>
  </>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  const generatedId = useId();
  const [control, ...supportingContent] = Children.toArray(children);
  const labelledControl = isValidElement<{ id?: string }>(control)
    ? cloneElement(control as ReactElement<{ id?: string }>, { id: control.props.id ?? generatedId })
    : control;
  const controlId = isValidElement<{ id?: string }>(labelledControl) ? labelledControl.props.id : generatedId;

  return (
    <div className="space-y-2">
      <Label htmlFor={controlId}>{label}</Label>
      {labelledControl}
      {supportingContent}
    </div>
  );
}
