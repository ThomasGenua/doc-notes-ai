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
import { useLoginHistory } from "@/hooks/useLoginHistory";
import { useTwoFactorAuth } from "@/hooks/useTwoFactorAuth";
import {
  useSecurityPreferences,
  SESSION_TIMEOUT_BOUNDS,
  AUDIO_RETENTION_BOUNDS,
} from "@/hooks/useSecurityPreferences";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { clearPhiBrowserStorage } from "@/lib/phiStorage";
import { toast } from "sonner";
import { format } from "date-fns";
import { TwoFactorSetup } from "@/components/auth/TwoFactorSetup";
import { DisableTwoFactorDialog } from "@/components/auth/DisableTwoFactorDialog";
import { RegenerateBackupCodesDialog } from "@/components/auth/RegenerateBackupCodesDialog";
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { Translate } from '@/lib/uiMessages';

/**
 * A stored login_history.event_type, as the account holder reads it. One
 * literal per value so the catalog check can see each; a type this screen
 * does not know yet is shown as stored rather than as nothing.
 */
function loginEventLabel(eventType: string, ui: Translate): string {
  switch (eventType) {
    case 'login_success':
      return ui('Successful Login');
    case 'login_failed':
      return ui('Failed Login Attempt');
    case 'logout':
      return ui('Signed Out');
    case 'password_reset':
      return ui('Password Reset');
    case 'password_change':
      return ui('Password Changed');
    default:
      return eventType;
  }
}

export function SecuritySettingsView() {
  const ui = useUiTranslation();
  const { user, signOut } = useAuth();
  const { history: loginHistory, isLoading: isLoadingHistory, logEvent } = useLoginHistory();
  const { isEnabled: twoFactorEnabled, isLoading: is2FALoading, refetchStatus } = useTwoFactorAuth();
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
      await logEvent('logout');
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
    
    if (newPassword.length < 8) {
      toast.error(ui("Password must be at least 8 characters"));
      return;
    }

    if (!user?.email) {
      toast.error(ui("Could not identify the signed-in account"));
      return;
    }

    setChangingPassword(true);
    try {
      // Re-authenticate before changing. updateUser does not require the old
      // password, so without this anyone who reaches an unlocked screen could
      // lock the clinician out of their own account. The form has always
      // collected the current password; it was simply never checked.
      const { error: reauthError } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: currentPassword,
      });
      if (reauthError) {
        toast.error(ui("Current password is incorrect"));
        // A failed re-authentication is a failed login, and belongs in the
        // same record a clinician reviews when checking for intrusion.
        await logEvent('login_failed');
        return;
      }

      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;

      await logEvent('password_change');
      toast.success(ui("Password updated"));
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not update password');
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
                  {ui(twoFactorEnabled ? 'Enabled' : 'Disabled')}
                </Badge>
              </div>
            </div>
            {/* These two tiles used to read "Password: Strong" — a fixed
                string, never assessed — and a count of the hardcoded session
                list. Both now report something the app actually knows. */}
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
            <div className="flex items-center gap-3 p-4 bg-accent/50 rounded-lg">
              <Monitor className="w-8 h-8 text-info" />
              <div>
                <p className="font-medium">{ui("Recent Sign-ins")}</p>
                <Badge variant="secondary">
                  {isLoadingHistory ? '—' : loginHistory.length}
                </Badge>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-6">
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
              <Label>{ui("Current Password")}</Label>
              <div className="relative">
                <Input 
                  type={showCurrentPassword ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={e => setCurrentPassword(e.target.value)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                  onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                >
                  {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label>{ui("New Password")}</Label>
              <div className="relative">
                <Input 
                  type={showNewPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                  onClick={() => setShowNewPassword(!showNewPassword)}
                >
                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label>{ui("Confirm New Password")}</Label>
              <Input 
                type="password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
              />
            </div>
            <Button onClick={handleChangePassword} className="w-full">
              {ui("Update Password")}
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
                        <p className="font-medium text-warning">
                          {ui("Recommended for HIPAA Compliance")}
                        </p>
                        <p className="text-sm text-muted-foreground mt-1">
                          {ui("Two-factor authentication helps protect patient data and is recommended for HIPAA compliance.")}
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
        onOpenChange={setShowSetup2FA}
        onComplete={refetchStatus}
      />

      {/* Disable 2FA Dialog */}
      <DisableTwoFactorDialog
        open={showDisable2FA}
        onOpenChange={setShowDisable2FA}
        onDisabled={refetchStatus}
      />

      {/* Regenerate Backup Codes Dialog */}
      <RegenerateBackupCodesDialog
        open={showRegenerateBackupCodes}
        onOpenChange={setShowRegenerateBackupCodes}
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
          <div className="flex items-center gap-4">
            <Label className="flex-shrink-0">{ui("Auto-logout after")}</Label>
            <Input 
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
            <Label className="flex-shrink-0">{ui("Delete recordings after")}</Label>
            <Input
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
              {ui("Individual sessions are not tracked, so this account cannot list its signed-in devices or revoke just one. It can end them all at once, below. If you believe someone else has access, do that, change your password, and review the login history \u2014 that history is the only record of who has signed in.")}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {ui("Signing out everywhere immediately ends every session on every device, including this one. You will need to sign in again.")}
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
            {ui("Recent authentication events for your account")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoadingHistory ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : loginHistory.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Clock className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p>{ui("No login history available")}</p>
            </div>
          ) : (
            <ScrollArea className="h-[250px]">
              <div className="space-y-2">
                {loginHistory.map((entry) => (
                  <div 
                    key={entry.id}
                    className="flex items-center justify-between p-3 border border-border rounded-lg"
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-2 h-2 rounded-full ${
                        entry.event_type === 'login_success' ? 'bg-success' :
                        entry.event_type === 'login_failed' ? 'bg-destructive' :
                        entry.event_type === 'logout' ? 'bg-muted0' :
                        'bg-warning'
                      }`} />
                      <div>
                        <p className="font-medium text-sm">
                          {loginEventLabel(entry.event_type, ui)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {entry.user_agent ? entry.user_agent.substring(0, 50) + '...' : ui('Unknown device')}
                          {entry.location && ` • ${entry.location}`}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {format(new Date(entry.created_at), 'MMM d, h:mm a')}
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
                {ui("Permanently delete your account and all associated data. This action cannot be undone. All patient records, notes, appointments, and other data will be permanently removed.")}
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
                      {ui("This will permanently delete your account and remove all of your data from our servers, including:")}
                      </p>
                      <ul className="list-disc list-inside space-y-1 text-sm">
                        <li>{ui("All patient records and medical history")}</li>
                        <li>{ui("Clinical notes and documentation")}</li>
                        <li>{ui("Appointments and scheduling data")}</li>
                        <li>{ui("Prescriptions and lab orders")}</li>
                        <li>{ui("Messages and communications")}</li>
                        <li>{ui("Profile and account settings")}</li>
                      </ul>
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
                          {ui(twoFactorEnabled ? "Confirm your password (if you have one):" : "Confirm your password:")}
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
                      {twoFactorEnabled && (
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

                          toast.success(ui("Account deleted successfully"));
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
