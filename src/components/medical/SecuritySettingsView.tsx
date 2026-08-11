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
import { IDLE_TIMEOUT_MINUTES, IDLE_WARNING_MINUTES } from "@/hooks/useSessionTimeout";
import { clearLocalPhiCaches } from "@/lib/localPhi";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { format } from "date-fns";
import { TwoFactorSetup } from "@/components/auth/TwoFactorSetup";
import { DisableTwoFactorDialog } from "@/components/auth/DisableTwoFactorDialog";
import { RegenerateBackupCodesDialog } from "@/components/auth/RegenerateBackupCodesDialog";

export function SecuritySettingsView() {
  const { user, signOut } = useAuth();
  const { history: loginHistory, isLoading: isLoadingHistory, logEvent } = useLoginHistory();
  const { isEnabled: twoFactorEnabled, isLoading: is2FALoading, refetchStatus } = useTwoFactorAuth();
  const navigate = useNavigate();
  const [showSetup2FA, setShowSetup2FA] = useState(false);
  const [showDisable2FA, setShowDisable2FA] = useState(false);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [showRegenerateBackup, setShowRegenerateBackup] = useState(false);
  const [isSigningOutAll, setIsSigningOutAll] = useState(false);

  // login_history is ordered newest-first by the hook, so the first match is
  // the most recent change.
  const lastPasswordChange = loginHistory.find(e => e.event_type === 'password_change')?.created_at;
  
  // Password change form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Encounter audio retention. null means "keep indefinitely" — the stored
  // default — rather than an unloaded value, so the UI can say so plainly.
  const [audioRetentionDays, setAudioRetentionDays] = useState<number | null>(null);
  const [savingRetention, setSavingRetention] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from('profiles')
        .select('encounter_audio_retention_days')
        .eq('user_id', user.id)
        .maybeSingle();
      if (!cancelled && data) setAudioRetentionDays(data.encounter_audio_retention_days);
    })();
    return () => { cancelled = true; };
  }, [user]);

  const saveAudioRetention = async () => {
    if (!user) return;
    // Mirrors the database CHECK. Catching it here means a typo gets a
    // sentence rather than a constraint violation.
    if (audioRetentionDays !== null &&
        (!Number.isFinite(audioRetentionDays) || audioRetentionDays < 1 || audioRetentionDays > 3650)) {
      toast.error('Enter between 1 and 3650 days, or leave blank to keep recordings.');
      return;
    }
    setSavingRetention(true);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ encounter_audio_retention_days: audioRetentionDays })
        .eq('user_id', user.id);
      if (error) throw error;
      toast.success(
        audioRetentionDays === null
          ? 'Recordings will be kept indefinitely.'
          : `Recordings will be deleted after ${audioRetentionDays} days.`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save retention setting');
    } finally {
      setSavingRetention(false);
    }
  };

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      toast.error('Please fill in all password fields');
      return;
    }
    
    if (newPassword !== confirmPassword) {
      toast.error('New passwords do not match');
      return;
    }
    
    if (newPassword.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }

    // Re-authenticate with the current password before changing it. Supabase's
    // updateUser() accepts a new password on the strength of the session alone,
    // which means an unattended logged-in workstation is enough to take over
    // the account. Asking for the existing password is the whole point of the
    // field above it — it was previously collected and ignored.
    if (!user?.email) {
      toast.error('You need to be signed in to change your password');
      return;
    }

    setIsChangingPassword(true);
    try {
      const { error: reauthError } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: currentPassword,
      });
      if (reauthError) {
        toast.error('Current password is incorrect');
        return;
      }

      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        toast.error(error.message);
        return;
      }

      void logEvent('password_change');
      toast.success('Password updated successfully');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } finally {
      setIsChangingPassword(false);
    }
  };

  /**
   * Global sign-out revokes every refresh token the account holds, not just
   * this tab's — the adapter routes this scope to POST /auth/logout-all, which
   * revokes them account-wide rather than only for the device that asked. It
   * signs this device out too; that is inherent to the scope, and the copy
   * above says so rather than surprising the user with it.
   */
  const signOutEverywhere = async () => {
    setIsSigningOutAll(true);
    try {
      const { error } = await supabase.auth.signOut({ scope: 'global' });
      if (error) {
        toast.error(error.message);
        return;
      }
      void logEvent('logout');
      // This path calls supabase.auth.signOut() directly rather than going
      // through useAuth's signOut, so it has to clear the browser-local PHI
      // caches itself. Signing out everywhere and leaving the search history
      // behind would be a strange place to stop.
      clearLocalPhiCaches();
      toast.success('Signed out on all devices');
      navigate('/auth');
    } finally {
      setIsSigningOutAll(false);
    }
  };

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div>
        <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
          <Shield className="w-6 h-6 text-primary" />
          Security Settings
        </h1>
        <p className="text-muted-foreground mt-1">
          Manage your account security and access controls
        </p>
      </div>

      {/* Security Status */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="w-5 h-5" />
            Security Status
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-3 gap-4">
            <div className="flex items-center gap-3 p-4 bg-accent/50 rounded-lg">
              {twoFactorEnabled ? (
                <CheckCircle2 className="w-8 h-8 text-success" />
              ) : (
                <AlertTriangle className="w-8 h-8 text-warning" />
              )}
              <div>
                <p className="font-medium">Two-Factor Auth</p>
                <Badge variant={twoFactorEnabled ? 'default' : 'secondary'}>
                  {twoFactorEnabled ? 'Enabled' : 'Disabled'}
                </Badge>
              </div>
            </div>
            {/* Was a hardcoded "Strong" badge, which asserted a verdict on a
                password nothing here has ever examined. The date it last
                changed is something we actually know. */}
            <div className="flex items-center gap-3 p-4 bg-accent/50 rounded-lg">
              <Key className="w-8 h-8 text-muted-foreground" />
              <div>
                <p className="font-medium">Password</p>
                <Badge variant="secondary">
                  {lastPasswordChange
                    ? `Changed ${format(new Date(lastPasswordChange), 'MMM d, yyyy')}`
                    : 'Not changed here yet'}
                </Badge>
              </div>
            </div>
            <div className="flex items-center gap-3 p-4 bg-accent/50 rounded-lg">
              <Clock className="w-8 h-8 text-info" />
              <div>
                <p className="font-medium">Auto-logout</p>
                <Badge variant="secondary">{IDLE_TIMEOUT_MINUTES} min idle</Badge>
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
              Change Password
            </CardTitle>
            <CardDescription>
              Update your password regularly for better security
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Current Password</Label>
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
              <Label>New Password</Label>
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
              <Label>Confirm New Password</Label>
              <Input 
                type="password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
              />
            </div>
            <Button onClick={handleChangePassword} className="w-full" disabled={isChangingPassword}>
              {isChangingPassword && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Update Password
            </Button>
          </CardContent>
        </Card>

        {/* Two-Factor Authentication */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Smartphone className="w-5 h-5" />
              Two-Factor Authentication
            </CardTitle>
            <CardDescription>
              Add an extra layer of security to your account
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
                      <p className="font-medium">2FA Status</p>
                      <p className="text-sm text-muted-foreground">
                        {twoFactorEnabled ? 'Your account is protected' : 'Not enabled'}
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
                          Recommended for HIPAA Compliance
                        </p>
                        <p className="text-sm text-muted-foreground mt-1">
                          Two-factor authentication helps protect patient data and is recommended for HIPAA compliance.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {twoFactorEnabled && (
                  <Button
                    variant="outline"
                    onClick={() => setShowRegenerateBackup(true)}
                    className="w-full"
                  >
                    <RefreshCw className="w-4 h-4 mr-2" />
                    Regenerate Backup Codes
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

      {/* Regenerate backup codes. The two-factor-auth edge function has
          supported 'regenerate-backup' all along and useTwoFactorAuth already
          exposed it — only the dialog was missing, so the button said "coming
          soon" for a feature that was fully built underneath it. */}
      <RegenerateBackupCodesDialog
        open={showRegenerateBackup}
        onOpenChange={setShowRegenerateBackup}
      />

      {/* Session Timeout */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="w-5 h-5" />
            Session Timeout
          </CardTitle>
          <CardDescription>
            Automatically log out after period of inactivity
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* Read-only until the preference is actually persisted and read back
              by useSessionTimeout. It was previously an editable field whose
              Save button raised "Session timeout updated" and stored nothing,
              so a clinician could set 5 minutes, be told it saved, and still be
              logged out on the 30-minute policy. */}
          <div className="flex items-center gap-3">
            <Clock className="w-5 h-5 text-muted-foreground flex-shrink-0" />
            <p className="text-sm">
              You are signed out automatically after{' '}
              <strong>{IDLE_TIMEOUT_MINUTES} minutes</strong> without activity, with a
              warning {IDLE_WARNING_MINUTES} minutes beforehand. This applies to every
              account and cannot be changed here yet.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Encounter audio retention */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AudioLines className="w-5 h-5" />
            Encounter Recording Retention
          </CardTitle>
          <CardDescription>
            How long the ambient scribe keeps the audio a note was generated from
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
                  Recordings are currently kept <strong>indefinitely</strong>. A recording is the
                  most identifying part of an encounter — set a period unless your retention
                  obligations require keeping them.
                </>
              ) : (
                <>
                  Recordings are deleted {audioRetentionDays} days after the encounter. The
                  transcript and the note are part of the clinical record and are never removed by
                  this setting.
                </>
              )}
            </span>
          </div>

          <div className="flex items-center gap-4 flex-wrap">
            <Label className="flex-shrink-0">Delete recordings after</Label>
            <Input
              type="number"
              value={audioRetentionDays ?? ""}
              placeholder="Never"
              onChange={(e) => {
                const raw = e.target.value.trim();
                setAudioRetentionDays(raw === "" ? null : parseInt(raw, 10));
              }}
              className="w-28"
              min={1}
              max={3650}
            />
            <span className="text-muted-foreground">days (blank to keep indefinitely)</span>
            <Button variant="outline" onClick={saveAudioRetention} disabled={savingRetention}>
              {savingRetention ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Sign out everywhere.

          This card used to list two hardcoded sessions ("Chrome on Windows",
          "New York, NY") with per-session Revoke buttons that only raised a
          toast. Supabase's client exposes no way to enumerate a user's sessions,
          so that list could never have been real. What it *can* do is revoke
          them all at once, which is the control that actually matters after a
          lost laptop — so that is what this offers now. */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Monitor className="w-5 h-5" />
            Signed-in Devices
          </CardTitle>
          <CardDescription>
            Lost a device, or signed in somewhere you shouldn't have?
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Signing out everywhere immediately ends every session on every device,
            including this one. You'll need to sign in again.
          </p>
          <Button variant="outline" onClick={signOutEverywhere} disabled={isSigningOutAll}>
            {isSigningOutAll ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <LogOut className="w-4 h-4 mr-2" />
            )}
            Sign out on all devices
          </Button>
        </CardContent>
      </Card>

      {/* Login History */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="w-5 h-5" />
            Login History
          </CardTitle>
          <CardDescription>
            Recent authentication events for your account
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
              <p>No login history available</p>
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
                          {entry.event_type === 'login_success' && 'Successful Login'}
                          {entry.event_type === 'login_failed' && 'Failed Login Attempt'}
                          {entry.event_type === 'logout' && 'Signed Out'}
                          {entry.event_type === 'password_reset' && 'Password Reset'}
                          {entry.event_type === 'password_change' && 'Password Changed'}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {entry.user_agent ? entry.user_agent.substring(0, 50) + '...' : 'Unknown device'}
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
            Danger Zone
          </CardTitle>
          <CardDescription>
            Irreversible actions that permanently affect your account
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-6">
          <div className="space-y-4">
            <div className="p-4 bg-destructive/5 border border-destructive/20 rounded-lg">
              <h4 className="font-medium text-foreground mb-2">Delete Account</h4>
              <p className="text-sm text-muted-foreground mb-4">
                Permanently delete your account and all associated data. This action cannot be undone. 
                All patient records, notes, appointments, and other data will be permanently removed.
              </p>
              
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive">
                    <Trash2 className="w-4 h-4 mr-2" />
                    Delete My Account
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle className="flex items-center gap-2 text-destructive">
                      <AlertTriangle className="w-5 h-5" />
                      Are you absolutely sure?
                    </AlertDialogTitle>
                    <AlertDialogDescription className="space-y-4">
                      <p>
                        This action <strong>cannot be undone</strong>. This will permanently delete your 
                        account and remove all of your data from our servers, including:
                      </p>
                      <ul className="list-disc list-inside space-y-1 text-sm">
                        <li>All patient records and medical history</li>
                        <li>Clinical notes and documentation</li>
                        <li>Appointments and scheduling data</li>
                        <li>Prescriptions and lab orders</li>
                        <li>Messages and communications</li>
                        <li>Profile and account settings</li>
                      </ul>
                      <div className="pt-2">
                        <Label htmlFor="delete-confirm" className="text-foreground">
                          Type <strong>DELETE</strong> to confirm:
                        </Label>
                        <Input
                          id="delete-confirm"
                          value={deleteConfirmText}
                          onChange={(e) => setDeleteConfirmText(e.target.value)}
                          placeholder="DELETE"
                          className="mt-2"
                        />
                      </div>
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel onClick={() => setDeleteConfirmText('')}>
                      Cancel
                    </AlertDialogCancel>
                    <AlertDialogAction
                      disabled={deleteConfirmText !== 'DELETE' || isDeleting}
                      onClick={async (e) => {
                        e.preventDefault();
                        if (deleteConfirmText !== 'DELETE') return;
                        
                        setIsDeleting(true);
                        try {
                          const { data: { session } } = await supabase.auth.getSession();
                          
                          if (!session) {
                            toast.error('Please sign in again to delete your account');
                            return;
                          }

                          const response = await supabase.functions.invoke('delete-account', {
                            headers: {
                              Authorization: `Bearer ${session.access_token}`,
                            },
                          });

                          if (response.error) {
                            throw new Error(response.error.message || 'Failed to delete account');
                          }

                          toast.success('Account deleted successfully');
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
                          Deleting...
                        </>
                      ) : (
                        <>
                          <Trash2 className="w-4 h-4 mr-2" />
                          Delete Account Permanently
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
