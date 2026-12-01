import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { 
  Shield, 
  Key, 
  Smartphone, 
  Monitor, 
  Clock,
  AlertTriangle,
  CheckCircle2,
  LogOut,
  Lock,
  Eye,
  EyeOff,
  Trash2,
  Loader2,
  RefreshCw,
  AudioLines
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useLoginHistory, type SignInAttempt } from "@/hooks/useLoginHistory";
import { useTwoFactorAuth } from "@/hooks/useTwoFactorAuth";
import {
  useSecurityPreferences,
  SESSION_TIMEOUT_BOUNDS,
  AUDIO_RETENTION_BOUNDS,
} from "@/hooks/useSecurityPreferences";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { changePassword } from "@/lib/api/client";
import { clearPhiBrowserStorage } from "@/lib/phiStorage";
import { validatePassword } from "@/lib/passwordPolicy";
import { twoFactorCodeComplete } from "@/lib/twoFactorCode";
import { toast } from "sonner";
import { format } from "date-fns";
import { TwoFactorSetup } from "@/components/auth/TwoFactorSetup";
import { DisableTwoFactorDialog } from "@/components/auth/DisableTwoFactorDialog";
import { RegenerateBackupCodesDialog } from "@/components/auth/RegenerateBackupCodesDialog";
import { TwoFactorCodeField } from "@/components/auth/TwoFactorCodeField";
import { PasswordStrengthIndicator } from "@/components/auth/PasswordStrengthIndicator";
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { Translate } from '@/lib/uiMessages';

/**
 * A login_attempts row, as the account holder reads it. One literal per
 * stored reason so the catalog check can see each; a reason this screen does
 * not know yet reads as the plain success or failure it is.
 */
function signInAttemptLabel(attempt: SignInAttempt, ui: Translate): string {
  switch (attempt.reason) {
    case null:
      return ui('Successful Login');
    case 'second_factor_pending':
      return ui('Password accepted, two-factor code not yet entered');
    case 'password_reset':
      return ui('Password Reset');
    case 'password_changed':
      return ui('Password Changed');
    case 'bad_password':
      return ui('Failed sign-in: wrong password');
    case 'bad_2fa_code':
      return ui('Failed sign-in: wrong two-factor code');
    case 'locked_out':
      return ui('Refused: too many failed attempts');
    case 'inactive':
      return ui('Refused: account deactivated');
    case 'email_unconfirmed':
      return ui('Refused: email address not verified');
    case 'bad_current_password':
      return ui('Wrong current password on this screen');
    case 'bad_reauth_code':
      return ui('Wrong two-factor code on this screen');
    default:
      return attempt.succeeded ? ui('Successful Login') : ui('Failed Login Attempt');
  }
}

/** What the server said about a password change, in the clinician's language. */
function passwordChangeError(code: string | undefined, fallback: string, ui: Translate): string {
  switch (code) {
    case 'invalid_current_password':
      return ui('Current password is incorrect');
    case 'current_password_required':
      return ui('Please fill in all password fields');
    case 'code_required':
      return ui('Enter a code from your authenticator app, or a backup code.');
    case 'invalid_code':
      return ui('Invalid verification code');
    case 'too_many_attempts':
      return ui('Too many incorrect attempts. Wait a few minutes and try again.');
    case 'reauth_unavailable':
      return ui('This account has no password to confirm with. Sign out and use “Forgot password?” to set one — the link goes to your address on file.');
    default:
      return fallback;
  }
}

interface SecuritySettingsViewProps {
  /**
   * The clinician's own settings, recording retention among them. Off for
   * office staff, who record nothing: on the front desk they get the account's
   * password, two-factor, sessions and sign-in history.
   */
  clinicalSettings?: boolean;
}

export function SecuritySettingsView({ clinicalSettings = true }: SecuritySettingsViewProps = {}) {
  const ui = useUiTranslation();
  const { signOut } = useAuth();
  const {
    attempts: signInAttempts,
    successfulSignIns,
    windowDays: signInWindowDays,
    isLoading: isLoadingHistory,
    failed: historyFailed,
    refetch: refetchHistory,
  } = useLoginHistory();
  const {
    isEnabled: twoFactorEnabled,
    isLoading: is2FALoading,
    isStatusUnknown: twoFactorUnknown,
    refetchStatus,
  } = useTwoFactorAuth();
  const navigate = useNavigate();
  const [showSetup2FA, setShowSetup2FA] = useState(false);
  const [showDisable2FA, setShowDisable2FA] = useState(false);
  const [showRegenerateBackupCodes, setShowRegenerateBackupCodes] = useState(false);
  const [sessionTimeoutMinutes, setSessionTimeoutMinutes] = useState(30);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [signingOutAll, setSigningOutAll] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  // Re-authentication for the deletion itself. The server requires whatever
  // the account actually has, so a password-only account never sees the code
  // field and an OAuth account with 2FA never sees the password one.
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteCode, setDeleteCode] = useState('');
  
  // Password change form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  // With two-factor on, the server asks for a code as well as the password.
  // Also shown if the server asks when this screen could not tell.
  const [passwordCode, setPasswordCode] = useState('');
  const [passwordCodeIsBackup, setPasswordCodeIsBackup] = useState(false);
  const [serverWantsCode, setServerWantsCode] = useState(false);
  const showPasswordCode = twoFactorEnabled || serverWantsCode;

  // Whenever a two-factor dialog closes, however it closes, ask the server
  // again: 2FA is switched on at the verify step, before the dialog's last
  // screen, so closing there used to leave this page saying it was off.
  const whenClosed = (setOpen: (open: boolean) => void) => (open: boolean) => {
    setOpen(open);
    if (!open) void refetchStatus();
  };

  // Both preferences come from the shared hook so this screen and the app
  // shell cannot disagree about what is currently in force.
  const preferences = useSecurityPreferences();
  const [audioRetentionDays, setAudioRetentionDays] = useState<number | null>(null);
  const [savingRetention, setSavingRetention] = useState(false);
  const [savingTimeout, setSavingTimeout] = useState(false);

  // Seed the editable copies once the stored values arrive.
  useEffect(() => {
    if (preferences.loading) return;
    setAudioRetentionDays(preferences.encounterAudioRetentionDays);
    setSessionTimeoutMinutes(preferences.sessionTimeoutMinutes);
  }, [preferences.loading, preferences.encounterAudioRetentionDays, preferences.sessionTimeoutMinutes]);

  const saveAudioRetention = async () => {
    // Mirrors the database CHECK, so a typo gets a sentence rather than a
    // constraint violation.
    if (audioRetentionDays !== null &&
        (!Number.isFinite(audioRetentionDays) ||
          audioRetentionDays < AUDIO_RETENTION_BOUNDS.min ||
          audioRetentionDays > AUDIO_RETENTION_BOUNDS.max)) {
      toast.error(
        `Enter between ${AUDIO_RETENTION_BOUNDS.min} and ${AUDIO_RETENTION_BOUNDS.max} days, or leave blank to keep recordings.`,
      );
      return;
    }
    setSavingRetention(true);
    const { error } = await preferences.save({ encounterAudioRetentionDays: audioRetentionDays });
    setSavingRetention(false);

    if (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save retention setting');
      return;
    }
    toast.success(
      audioRetentionDays === null
        ? 'Recordings will be kept indefinitely.'
        : `Recordings will be deleted after ${audioRetentionDays} days.`,
    );
  };

  const saveSessionTimeout = async () => {
    if (!Number.isFinite(sessionTimeoutMinutes) ||
        sessionTimeoutMinutes < SESSION_TIMEOUT_BOUNDS.min ||
        sessionTimeoutMinutes > SESSION_TIMEOUT_BOUNDS.max) {
      toast.error(
        `Enter between ${SESSION_TIMEOUT_BOUNDS.min} and ${SESSION_TIMEOUT_BOUNDS.max} minutes.`,
      );
      return;
    }
    setSavingTimeout(true);
    const { error } = await preferences.save({ sessionTimeoutMinutes });
    setSavingTimeout(false);

    if (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save session timeout');
      return;
    }
    // The timer re-arms from this value, so the change is in force immediately
    // rather than at the next sign-in.
    toast.success(`You will be signed out after ${sessionTimeoutMinutes} minutes of inactivity.`);
  };

  /**
   * Revokes every refresh token the account holds, not just this tab's.
   *
   * The card below used to offer this as a button that raised a success toast
   * and did nothing. Supabase exposes no way to *enumerate* a user's sessions —
   * which is why the device list it showed could never have been real — but it
   * can revoke them all at once, and that is the control that matters after a
   * lost laptop. It signs this device out too; the copy says so rather than
   * surprising the clinician with it.
   */
  const signOutEverywhere = async () => {
    setSigningOutAll(true);
    try {
      const { error } = await supabase.auth.signOut({ scope: 'global' });
      if (error) {
        toast.error(error.message);
        return;
      }
      // This path calls supabase.auth.signOut() directly rather than going
      // through useAuth's signOut, so it has to clear the browser-local PHI
      // stores itself. Revoking every session and leaving the previous
      // clinician's search history on the machine would be a strange place to
      // stop.
      clearPhiBrowserStorage();
      toast.success(ui("Signed out on all devices"));
      navigate('/auth');
    } finally {
      setSigningOutAll(false);
    }
  };

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      toast.error(ui("Please fill in all password fields"));
      return;
    }
    
    if (newPassword !== confirmPassword) {
      toast.error(ui("New passwords do not match"));
      return;
    }
    
    if (validatePassword(newPassword)) {
      toast.error(ui("Choose a password of at least 8 characters with an uppercase letter, a lowercase letter and a number."));
      return;
    }

    if (showPasswordCode && !twoFactorCodeComplete(passwordCode, passwordCodeIsBackup)) {
      toast.error(ui('Enter a code from your authenticator app, or a backup code.'));
      return;
    }

    setChangingPassword(true);
    try {
      // The server checks the current password (and the code, with 2FA on).
      // It used to be checked here, by signing in from the browser — a check
      // the browser ran on itself while the server changed the password for
      // any valid token.
      const { error } = await changePassword({
        currentPassword,
        newPassword,
        ...(showPasswordCode ? { code: passwordCode } : {}),
      });
      if (error) {
        if (error.code === 'code_required') setServerWantsCode(true);
        toast.error(passwordChangeError(error.code, error.message, ui));
        // A wrong answer is recorded in the sign-in history below.
        void refetchHistory();
        return;
      }

      // Every other session was revoked with the change; this one was
      // replaced, so the clinician stays signed in here.
      toast.success(ui("Password updated. Other devices are signed out within 15 minutes; this one stays signed in."));
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordCode('');
      void refetchHistory();
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div className="flex-1 p-4 md:p-6 space-y-6 overflow-auto">
      <div>
        <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
          <Shield className="w-6 h-6 text-primary" />
          {ui("Security Settings")}
        </h1>
        <p className="text-muted-foreground mt-1">
          {ui("Manage your account security and access controls")}
        </p>
      </div>

      {/* Security Status */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="w-5 h-5" />
            {ui("Security Status")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="flex items-center gap-3 p-4 bg-accent/50 rounded-lg">
              {twoFactorEnabled ? (
                <CheckCircle2 className="w-8 h-8 text-success" />
              ) : (
                <AlertTriangle className="w-8 h-8 text-warning" />
              )}
              <div>
                <p className="font-medium">{ui("Two-Factor Auth")}</p>
                <Badge variant={twoFactorEnabled ? 'default' : 'secondary'}>
                  {is2FALoading ? '—' : ui(twoFactorUnknown ? 'Unknown' : twoFactorEnabled ? 'Enabled' : 'Disabled')}
                </Badge>
              </div>
            </div>
            {/* These two tiles used to read "Password: Strong" — a fixed
                string, never assessed — and a count of the hardcoded session
                list. Both now report something the app actually knows. */}
            {clinicalSettings && (
              <div className="flex items-center gap-3 p-4 bg-accent/50 rounded-lg">
                {audioRetentionDays === null ? (
                  <AlertTriangle className="w-8 h-8 text-warning" />
                ) : (
                  <CheckCircle2 className="w-8 h-8 text-success" />
                )}
                <div>
                  <p className="font-medium">{ui("Recording Retention")}</p>
                  <Badge variant={audioRetentionDays === null ? 'secondary' : 'default'}>
                    {audioRetentionDays === null
                      ? ui('Kept indefinitely')
                      : ui('{count} days', { count: audioRetentionDays })}
                  </Badge>
                </div>
              </div>
            )}
            <div className="flex items-center gap-3 p-4 bg-accent/50 rounded-lg">
              <Monitor className="w-8 h-8 text-info" />
              <div>
                <p className="font-medium">{ui("Recent Sign-ins")}</p>
                <Badge variant="secondary">
                  {successfulSignIns === null ? '—' : successfulSignIns}
                </Badge>
                <p className="text-xs text-muted-foreground mt-1">
                  {ui("Completed sign-ins, last {days} days", { days: signInWindowDays })}
                </p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Change Password */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Key className="w-5 h-5" />
              {ui("Change Password")}
            </CardTitle>
            <CardDescription>
              {ui("Update your password regularly for better security")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="current-password">{ui("Current Password")}</Label>
              <div className="relative">
                <Input 
                  id="current-password"
                  type={showCurrentPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={e => setCurrentPassword(e.target.value)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                  onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                  aria-label={ui(showCurrentPassword ? 'Hide current password' : 'Show current password')}
                  aria-pressed={showCurrentPassword}
                >
                  {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-password">{ui("New Password")}</Label>
              <div className="relative">
                <Input 
                  id="new-password"
                  type={showNewPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                  onClick={() => setShowNewPassword(!showNewPassword)}
                  aria-label={ui(showNewPassword ? 'Hide new password' : 'Show new password')}
                  aria-pressed={showNewPassword}
                >
                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </Button>
              </div>
            </div>
            <PasswordStrengthIndicator password={newPassword} />
            <div className="space-y-2">
              <Label htmlFor="confirm-new-password">{ui("Confirm New Password")}</Label>
              <Input 
                id="confirm-new-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
              />
            </div>
            {showPasswordCode && (
              <TwoFactorCodeField
                id="password-change-code"
                value={passwordCode}
                onChange={setPasswordCode}
                backup={passwordCodeIsBackup}
                onBackupChange={(backup) => {
                  setPasswordCodeIsBackup(backup);
                  setPasswordCode('');
                }}
              />
            )}
            <p className="text-xs text-muted-foreground">
              {ui("Changing your password signs out every other device.")}
            </p>
            <Button onClick={handleChangePassword} className="w-full" disabled={changingPassword}>
              {changingPassword ? <Loader2 className="w-4 h-4 animate-spin" /> : ui("Update Password")}
            </Button>
          </CardContent>
        </Card>

        {/* Two-Factor Authentication */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Smartphone className="w-5 h-5" />
              {ui("Two-Factor Authentication")}
            </CardTitle>
            <CardDescription>
              {ui("Add an extra layer of security to your account")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {is2FALoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              </div>
            ) : twoFactorUnknown ? (
              // Not a switch showing "off": that is the wrong answer to give
              // when the answer is not known, and flipping it would try to
              // enrol an account that may already be enrolled.
              <div className="flex items-start gap-3 p-4 border border-warning/30 bg-warning/10 rounded-lg">
                <AlertTriangle className="w-5 h-5 text-warning flex-shrink-0 mt-0.5" />
                <div className="space-y-2">
                  <p className="text-sm">{ui("Could not check whether two-factor authentication is on.")}</p>
                  <Button variant="outline" size="sm" onClick={() => void refetchStatus()}>
                    {ui("Retry")}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between p-4 bg-accent/50 rounded-lg">
                  <div className="flex items-center gap-3">
                    <Lock className={twoFactorEnabled ? 'text-success' : 'text-muted-foreground'} />
                    <div>
                      <p className="font-medium">{ui("2FA Status")}</p>
                      <p className="text-sm text-muted-foreground">
                        {ui(twoFactorEnabled ? 'Your account is protected' : 'Not enabled')}
                      </p>
                    </div>
                  </div>
                  <Switch 
                    aria-label={ui("Two-factor authentication")}
                    checked={twoFactorEnabled}
                    onCheckedChange={checked => {
                      if (checked) {
                        setShowSetup2FA(true);
                      } else {
                        setShowDisable2FA(true);
                      }
                    }}
                  />
                </div>
                
                {!twoFactorEnabled && (
                  <div className="p-4 border border-warning/50 bg-warning/10 rounded-lg">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="w-5 h-5 text-warning flex-shrink-0 mt-0.5" />
                      <div>
                        {/* The warning colour as text on its own tint was 2:1. */}
                        <p className="font-medium text-amber-800 dark:text-amber-300">
                          {ui("Recommended for accounts holding patient information")}
                        </p>
                        <p className="text-sm text-foreground/80 mt-1">
                          {ui("Privacy law in Canada expects reasonable safeguards for patient health information. With two-factor authentication, a stolen or guessed password is not enough to open your account.")}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {twoFactorEnabled && (
                  <Button
                    variant="outline"
                    onClick={() => setShowRegenerateBackupCodes(true)}
                    className="w-full"
                  >
                    <RefreshCw className="w-4 h-4 mr-2" />
                    {ui("Regenerate Backup Codes")}
                  </Button>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 2FA Setup Dialog */}
      <TwoFactorSetup 
        open={showSetup2FA} 
        onOpenChange={whenClosed(setShowSetup2FA)}
      />

      {/* Disable 2FA Dialog */}
      <DisableTwoFactorDialog
        open={showDisable2FA}
        onOpenChange={whenClosed(setShowDisable2FA)}
      />

      {/* Regenerate Backup Codes Dialog */}
      <RegenerateBackupCodesDialog
        open={showRegenerateBackupCodes}
        onOpenChange={whenClosed(setShowRegenerateBackupCodes)}
      />

      {/* Session Timeout */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="w-5 h-5" />
            {ui("Session Timeout")}
          </CardTitle>
          <CardDescription>
            {ui("Automatically log out after period of inactivity")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-4 flex-wrap">
            <Label htmlFor="session-timeout-minutes" className="flex-shrink-0">{ui("Auto-logout after")}</Label>
            <Input 
              id="session-timeout-minutes"
              type="number" 
              value={sessionTimeoutMinutes}
              onChange={e => setSessionTimeoutMinutes(parseInt(e.target.value) || 30)}
              className="w-24"
              min={SESSION_TIMEOUT_BOUNDS.min}
              max={SESSION_TIMEOUT_BOUNDS.max}
            />
            <span className="text-muted-foreground">{ui("minutes of inactivity")}</span>
            <Button variant="outline" onClick={saveSessionTimeout} disabled={savingTimeout}>
              {savingTimeout ? <Loader2 className="w-4 h-4 animate-spin" /> : ui('Save')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {clinicalSettings && (
        <>
        {/* Encounter audio retention */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AudioLines className="w-5 h-5" />
              {ui("Encounter Recording Retention")}
            </CardTitle>
            <CardDescription>
              {ui("How long the ambient scribe keeps the audio a note was generated from")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Stated plainly because the default is to keep them. A clinician
                should not have to infer that recordings accumulate forever. */}
            <div
              className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
                audioRetentionDays === null
                  ? "border-warning/30 bg-warning/5"
                  : "border-border bg-muted/40"
              }`}
            >
              <AlertTriangle
                className={`w-4 h-4 mt-0.5 flex-shrink-0 ${
                  audioRetentionDays === null ? "text-warning" : "text-muted-foreground"
                }`}
              />
              <span>
                {audioRetentionDays === null ? (
                  <>
                    <strong>{ui("Recordings are currently kept indefinitely.")}</strong>{" "}
                    {ui("A recording is the most identifying part of an encounter — set a period unless your retention obligations require keeping them.")}
                  </>
                ) : (
                  <>
                    {ui("Recordings are deleted {days} days after the encounter. The transcript and the note are part of the clinical record and are never removed by this setting.", { days: audioRetentionDays })}
                  </>
                )}
              </span>
            </div>

            <div className="flex items-center gap-4 flex-wrap">
              <Label htmlFor="audio-retention-days" className="flex-shrink-0">{ui("Delete recordings after")}</Label>
              <Input
                id="audio-retention-days"
                type="number"
                value={audioRetentionDays ?? ""}
                placeholder={ui("Never")}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  setAudioRetentionDays(raw === "" ? null : parseInt(raw, 10));
                }}
                className="w-28"
                min={AUDIO_RETENTION_BOUNDS.min}
                max={AUDIO_RETENTION_BOUNDS.max}
              />
              <span className="text-muted-foreground">{ui("days (blank to keep indefinitely)")}</span>
              <Button variant="outline" onClick={saveAudioRetention} disabled={savingRetention}>
                {savingRetention ? <Loader2 className="w-4 h-4 animate-spin" /> : ui("Save")}
              </Button>
            </div>
          </CardContent>
        </Card>
        </>
      )}

      {/* Sessions
          The card here used to list two hardcoded devices ("Chrome on Windows,
          New York, NY") identically for every user, with Revoke and Sign out
          all other sessions buttons that only raised a success toast. That is
          the surface a clinician checks when they suspect someone else is in
          their account: it showed them fiction and then confirmed an action it
          had not performed. Nothing here tracks sessions server-side, so the
          honest version says what cannot be done, and does the part that can. */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Monitor className="w-5 h-5" />
            {ui("Sessions")}
          </CardTitle>
          <CardDescription>
            {ui("Where your account is signed in")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm">
            <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0 text-warning" />
            <span>
              {ui("Individual sessions are not tracked, so this account cannot list its signed-in devices or revoke just one. It can end them all at once, below. If you believe someone else has access, do that, change your password, and review the sign-in history below.")}
            </span>
          </div>
          {/* Access tokens are self-contained and live 15 minutes; revoking the
              refresh tokens stops renewal, not a token already handed out. */}
          <p className="text-sm text-muted-foreground">
            {ui("Signing out everywhere ends this session now, along with this browser's other tabs. Other devices can no longer renew their sign-in and are signed out when their current access expires, within 15 minutes.")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void signOutEverywhere()} disabled={signingOutAll}>
              {signingOutAll ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <LogOut className="w-4 h-4 mr-2" />
              )}
              {ui("Sign out on all devices")}
            </Button>
            <Button variant="ghost" onClick={signOut}>
              {ui("Sign out on this device")}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Login History */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="w-5 h-5" />
            {ui("Login History")}
          </CardTitle>
          <CardDescription>
            {ui("Your most recent sign-in attempts, as the server recorded them, failed ones included")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoadingHistory ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : historyFailed ? (
            // Not the empty state: "no sign-ins" and "could not ask" are
            // different answers on the screen someone checks for intrusion.
            <div className="text-center py-8 space-y-3">
              <p className="text-sm text-destructive">{ui("Sign-in history could not be loaded.")}</p>
              <Button variant="outline" size="sm" onClick={() => void refetchHistory()}>
                {ui("Retry")}
              </Button>
            </div>
          ) : signInAttempts.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Clock className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p>{ui("No login history available")}</p>
            </div>
          ) : (
            // A list of rows with nothing to tab to: focusable itself, or a keyboard cannot scroll it.
            <ScrollArea className="h-[250px]" viewportProps={{ tabIndex: 0, 'aria-label': ui("Login History") }}>
              <div className="space-y-2">
                {signInAttempts.map((attempt) => (
                  <div 
                    key={attempt.id}
                    className="flex items-center justify-between p-3 border border-border rounded-lg"
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-2 h-2 rounded-full ${
                        !attempt.succeeded ? 'bg-destructive' :
                        attempt.reason === null ? 'bg-success' :
                        'bg-warning'
                      }`} />
                      <div>
                        <p className={`font-medium text-sm ${attempt.succeeded ? '' : 'text-destructive'}`}>
                          {signInAttemptLabel(attempt, ui)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {attempt.userAgent ? attempt.userAgent.substring(0, 50) + '...' : ui('Unknown device')}
                          {attempt.ipAddress && ` • ${attempt.ipAddress}`}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {format(new Date(attempt.createdAt), 'MMM d, h:mm a')}
                    </span>
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      {/* Danger Zone - Account Deletion */}
      <Card className="border-destructive/50">
        <CardHeader className="bg-destructive/5">
          <CardTitle className="flex items-center gap-2 text-destructive">
            <Trash2 className="w-5 h-5" />
            {ui("Danger Zone")}
          </CardTitle>
          <CardDescription>
            {ui("Irreversible actions that permanently affect your account")}
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-6">
          <div className="space-y-4">
            <div className="p-4 bg-destructive/5 border border-destructive/20 rounded-lg">
              <h4 className="font-medium text-foreground mb-2">{ui("Delete Account")}</h4>
              <p className="text-sm text-muted-foreground mb-4">
                {ui("Permanently delete your account, every patient chart in it and the files you uploaded. This action cannot be undone. The confirmation lists what is deleted and what is kept.")}
              </p>
              
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive">
                    <Trash2 className="w-4 h-4 mr-2" />
                    {ui("Delete My Account")}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle className="flex items-center gap-2 text-destructive">
                      <AlertTriangle className="w-5 h-5" />
                      {ui("Are you absolutely sure?")}
                    </AlertDialogTitle>
                    <AlertDialogDescription className="space-y-4">
                      <p>
                        <strong>{ui("This action cannot be undone.")}</strong>{" "}
                        {ui("This permanently deletes your account and the following from our servers:")}
                      </p>
                      <ul className="list-disc list-inside space-y-1 text-sm">
                        <li>{ui("Your profile and sign-in")}</li>
                        <li>{ui("Every patient chart: history, notes (including signed notes), letters, referrals, pre-visit briefs, vitals, prescriptions, lab orders and results, immunizations, appointments, forms and documents")}</li>
                        <li>{ui("Clinic tools: tasks and handoffs, patient intake reports, results follow-up, form drafts and the blank forms you published")}</li>
                        <li>{ui("Tasks and reminders, messages, scribe workspaces and phrases, templates and favourites")}</li>
                        <li>{ui("OHIP claims and batches, EMR hand-off records, fax records, lab interface messages, superbills and patient payments")}</li>
                        <li>{ui("The files you uploaded: documents, photos and recordings")}</li>
                      </ul>
                      <p className="text-sm">
                        <strong>{ui("Kept:")}</strong>{" "}
                        {ui("The audit log (who opened or changed records) is kept, as are sign-in records and consent and merge history; none of these hold chart content. Records from tools outside the pilot (care plans, flowsheets, medication reconciliations, billing claims and remittances, and AI request logs) are not removed automatically. Contact support to have those removed.")}
                      </p>
                      <div className="pt-2">
                        <Label htmlFor="delete-confirm" className="text-foreground">
                          {/* The word itself is what the check compares against, so it is
                              never translated: a French clinician types DELETE. */}
                          {ui("Type {word} to confirm:", { word: "DELETE" })}
                        </Label>
                        <Input
                          id="delete-confirm"
                          value={deleteConfirmText}
                          onChange={(e) => setDeleteConfirmText(e.target.value)}
                          placeholder="DELETE"
                          className="mt-2"
                        />
                      </div>
                      {/*
                        Typing DELETE is this browser checking itself, and it is
                        worth keeping — it stops the wrong button being clicked.
                        It is not what makes the deletion safe. The credential
                        below is, and it is checked by the server.
                      */}
                      <div className="pt-2">
                        <Label htmlFor="delete-password" className="text-foreground">
                          {ui(twoFactorEnabled || twoFactorUnknown ? "Confirm your password (if you have one):" : "Confirm your password:")}
                        </Label>
                        <Input
                          id="delete-password"
                          type="password"
                          autoComplete="current-password"
                          value={deletePassword}
                          onChange={(e) => setDeletePassword(e.target.value)}
                          className="mt-2"
                        />
                      </div>
                      {(twoFactorEnabled || twoFactorUnknown) && (
                        <div className="pt-2">
                          <Label htmlFor="delete-code" className="text-foreground">
                            {ui("Authenticator code, or a backup code:")}
                          </Label>
                          <Input
                            id="delete-code"
                            inputMode="text"
                            autoComplete="one-time-code"
                            value={deleteCode}
                            onChange={(e) => setDeleteCode(e.target.value)}
                            className="mt-2"
                          />
                        </div>
                      )}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel
                      onClick={() => {
                        setDeleteConfirmText('');
                        setDeletePassword('');
                        setDeleteCode('');
                      }}
                    >
                      {ui("Cancel")}
                    </AlertDialogCancel>
                    <AlertDialogAction
                      // At least one credential, not a guess about which. Only
                      // the server knows whether this account has a password —
                      // an OAuth account that has enabled 2FA has none — and
                      // requiring the wrong one here would lock it out of its
                      // own deletion. Requiring *something* is what stops an
                      // empty submit spending one of three attempts an hour on
                      // a message the client could have given for free.
                      disabled={
                        deleteConfirmText !== 'DELETE' ||
                        (!deletePassword && !deleteCode) ||
                        isDeleting
                      }
                      onClick={async (e) => {
                        e.preventDefault();
                        if (deleteConfirmText !== 'DELETE') return;
                        
                        setIsDeleting(true);
                        try {
                          const { data: { session } } = await supabase.auth.getSession();
                          
                          if (!session) {
                            toast.error(ui("Please sign in again to delete your account"));
                            return;
                          }

                          const response = await supabase.functions.invoke('delete-account', {
                            headers: {
                              Authorization: `Bearer ${session.access_token}`,
                            },
                            // The server decides which of these it needs; an
                            // account with no password ignores the first and an
                            // account without 2FA ignores the second.
                            body: { password: deletePassword, code: deleteCode },
                          });

                          if (response.error) {
                            throw new Error(response.error.message || 'Failed to delete account');
                          }

                          // The server says whether the uploaded files could be
                          // removed too. If not, the account is gone but the
                          // files are not, and the clinician is told so.
                          const storageCleared = (response.data as { storageCleared?: boolean | null } | null)?.storageCleared;
                          if (storageCleared === false) {
                            toast.warning(ui("Your account was deleted, but some stored files could not be removed. Contact support to have them removed."));
                          } else {
                            toast.success(ui("Account deleted successfully"));
                          }
                          await signOut();
                          navigate('/');
                        } catch (error) {
                          console.error('Account deletion error:', error);
                          toast.error(error instanceof Error ? error.message : 'Failed to delete account');
                        } finally {
                          setIsDeleting(false);
                        }
                      }}
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                      {isDeleting ? (
                        <>
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          {ui("Deleting...")}
                        </>
                      ) : (
                        <>
                          <Trash2 className="w-4 h-4 mr-2" />
                          {ui("Delete Account Permanently")}
                        </>
                      )}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
