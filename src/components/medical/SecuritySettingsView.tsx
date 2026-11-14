import { useState } from "react";
import { format } from "date-fns";
import { AlertTriangle, CheckCircle2, Clock, Key, Loader2, Lock, Shield, Smartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DisableTwoFactorDialog } from "@/components/auth/DisableTwoFactorDialog";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { TwoFactorSetup } from "@/components/auth/TwoFactorSetup";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/useAuth";
import { useLoginHistory } from "@/hooks/useLoginHistory";
import { useTwoFactorAuth } from "@/hooks/useTwoFactorAuth";
import { api } from "@/lib/api/client";
import type { ViewType } from "@/types/medical";
import { AccountSettingsTabs } from "./AccountSettingsTabs";

export function SecuritySettingsView({ onNavigate }: { onNavigate?: (view: ViewType) => void }) {
  const { user, signOut } = useAuth();
  const { history: loginHistory, isLoading: isLoadingHistory, logEvent } = useLoginHistory();
  const { isEnabled: twoFactorEnabled, isLoading: is2FALoading, refetchStatus } = useTwoFactorAuth();
  const [showSetup2FA, setShowSetup2FA] = useState(false);
  const [showDisable2FA, setShowDisable2FA] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  // TOTP or backup code, asked for with a password change when 2FA is on.
  const [passwordCode, setPasswordCode] = useState("");
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  // Re-authentication for the deletion itself, checked by the server: a
  // password if the account has one, plus a code if two-factor is on.
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteCode, setDeleteCode] = useState("");

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      toast.error("Complete all password fields");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match");
      return;
    }
    if (newPassword.length < 8) {
      toast.error("Password must be at least 8 characters");
      return;
    }
    if (!user?.email) {
      toast.error("Could not identify the signed-in account");
      return;
    }

    if (twoFactorEnabled && !passwordCode.trim()) {
      toast.error("Enter a code from your authenticator app, or a backup code");
      return;
    }

    setChangingPassword(true);
    try {
      // The server checks the current password (and the code when two-factor
      // is on) itself; a bearer token alone no longer changes the password.
      const { error } = await api.auth.updateUser({
        password: newPassword,
        currentPassword,
        ...(twoFactorEnabled ? { code: passwordCode.trim() } : {}),
      });
      if (error) {
        if (error.code === "invalid_current_password") await logEvent("login_failed");
        throw new Error(error.message);
      }
      await logEvent("password_change");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordCode("");
      toast.success("Password updated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update password");
    } finally {
      setChangingPassword(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText !== "DELETE" || deletingAccount) return;
    setDeletingAccount(true);
    try {
      const { error } = await api.functions.invoke("delete-account", {
        body: { password: deletePassword, code: deleteCode },
      });
      if (error) throw new Error(error.message);
      toast.success("Your account has been permanently deleted");
      await signOut();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete account");
      setDeletingAccount(false);
    }
  };

  return (
    <div className="flex-1 space-y-6 overflow-auto p-4 md:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground">
            <Shield className="h-6 w-6 text-primary" />
            Security Settings
          </h1>
          <p className="mt-1 text-muted-foreground">Manage password security and two-factor authentication.</p>
        </div>
        <AccountSettingsTabs active="security" onNavigate={onNavigate} />
      </div>

      <Card>
        <CardHeader><CardTitle>Security Status</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="flex items-center gap-3 rounded-lg bg-accent/50 p-4">
            {twoFactorEnabled
              ? <CheckCircle2 className="h-8 w-8 text-success" />
              : <AlertTriangle className="h-8 w-8 text-warning" />}
            <div>
              <p className="font-medium">Two-factor authentication</p>
              <Badge variant={twoFactorEnabled ? "default" : "secondary"}>
                {twoFactorEnabled ? "Enabled" : "Disabled"}
              </Badge>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-lg bg-accent/50 p-4">
            <Clock className="h-8 w-8 text-info" />
            <div>
              <p className="font-medium">Recent authentication events</p>
              <Badge variant="secondary">{isLoadingHistory ? "—" : loginHistory.length}</Badge>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Key className="h-5 w-5" />Change Password</CardTitle>
            <CardDescription>Your current password is verified before it is changed.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Current password</Label>
              <PasswordInput value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" toggleLabel="Show or hide current password" />
            </div>
            <div className="space-y-2">
              <Label>New password</Label>
              <PasswordInput value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" toggleLabel="Show or hide new password" />
            </div>
            <div className="space-y-2">
              <Label>Confirm new password</Label>
              <PasswordInput value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" toggleLabel="Show or hide confirmation password" />
            </div>
            {twoFactorEnabled && (
              <div className="space-y-2">
                <Label htmlFor="change-password-code">Authenticator code, or a backup code</Label>
                <Input id="change-password-code" value={passwordCode} onChange={(event) => setPasswordCode(event.target.value)} autoComplete="one-time-code" inputMode="text" maxLength={9} />
              </div>
            )}
            <Button className="w-full" onClick={() => void handleChangePassword()} disabled={changingPassword}>
              {changingPassword && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Update password
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Smartphone className="h-5 w-5" />Two-Factor Authentication</CardTitle>
            <CardDescription>Add an extra layer of protection to your account.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {is2FALoading ? (
              <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
            ) : (
              <>
                <div className="flex items-center justify-between rounded-lg bg-accent/50 p-4">
                  <div className="flex items-center gap-3">
                    <Lock className={twoFactorEnabled ? "text-success" : "text-muted-foreground"} />
                    <div>
                      <p className="font-medium">2FA status</p>
                      <p className="text-sm text-muted-foreground">{twoFactorEnabled ? "Your account is protected" : "Not enabled"}</p>
                    </div>
                  </div>
                  <Switch checked={twoFactorEnabled} onCheckedChange={(checked) => checked ? setShowSetup2FA(true) : setShowDisable2FA(true)} />
                </div>
                {!twoFactorEnabled && (
                  <div className="flex items-start gap-3 rounded-lg border border-warning/50 bg-warning/10 p-4">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
                    <p className="text-sm text-muted-foreground">Two-factor authentication is recommended for accounts that access clinical information.</p>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <TwoFactorSetup open={showSetup2FA} onOpenChange={setShowSetup2FA} onComplete={refetchStatus} />
      <DisableTwoFactorDialog open={showDisable2FA} onOpenChange={setShowDisable2FA} onDisabled={refetchStatus} />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Clock className="h-5 w-5" />Login History</CardTitle>
          <CardDescription>Recent authentication events for your account.</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoadingHistory ? (
            <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : loginHistory.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">No login history available</div>
          ) : (
            <ScrollArea className="h-[250px]">
              <div className="space-y-2">
                {loginHistory.map((entry) => (
                  <div key={entry.id} className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{entry.event_type.replace(/_/g, " ")}</p>
                      <p className="truncate text-xs text-muted-foreground">{entry.user_agent || "Unknown device"}{entry.location ? ` • ${entry.location}` : ""}</p>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">{format(new Date(entry.created_at), "MMM d, h:mm a")}</span>
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <Trash2 className="h-5 w-5" />
            Delete account
          </CardTitle>
          <CardDescription>
            Permanently remove your GPTDoc account and associated application data.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            This cannot be undone. Export any records you are legally required to retain before deleting your account.
          </p>
          <AlertDialog
            onOpenChange={(open) => {
              if (!open && !deletingAccount) {
                setDeleteConfirmText("");
                setDeletePassword("");
                setDeleteCode("");
              }
            }}
          >
            <AlertDialogTrigger asChild>
              <Button variant="destructive">
                <Trash2 className="mr-2 h-4 w-4" />
                Delete my account
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] overflow-y-auto sm:max-w-lg">
              <AlertDialogHeader>
                <AlertDialogTitle className="flex items-center gap-2 text-destructive">
                  <AlertTriangle className="h-5 w-5" />
                  Permanently delete this account?
                </AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-4 text-left">
                    <p>
                      Your account, appointments, notes, clinical records, messages, and account settings will be permanently removed.
                    </p>
                    <p>You remain responsible for retaining any records required by your licensing regulator.</p>
                    <div className="space-y-2">
                      <Label htmlFor="delete-account-confirm" className="text-foreground">
                        Type <strong>DELETE</strong> to confirm
                      </Label>
                      <Input
                        id="delete-account-confirm"
                        value={deleteConfirmText}
                        onChange={(event) => setDeleteConfirmText(event.target.value)}
                        placeholder="DELETE"
                        autoComplete="off"
                        disabled={deletingAccount}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="delete-account-password" className="text-foreground">
                        Confirm your password{twoFactorEnabled ? " (if you have one)" : ""}
                      </Label>
                      <Input
                        id="delete-account-password"
                        type="password"
                        value={deletePassword}
                        onChange={(event) => setDeletePassword(event.target.value)}
                        autoComplete="current-password"
                        disabled={deletingAccount}
                      />
                    </div>
                    {twoFactorEnabled && (
                      <div className="space-y-2">
                        <Label htmlFor="delete-account-code" className="text-foreground">
                          Authenticator code, or a backup code
                        </Label>
                        <Input
                          id="delete-account-code"
                          value={deleteCode}
                          onChange={(event) => setDeleteCode(event.target.value)}
                          autoComplete="one-time-code"
                          disabled={deletingAccount}
                        />
                      </div>
                    )}
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deletingAccount}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  disabled={deleteConfirmText !== "DELETE" || (!deletePassword && !deleteCode) || deletingAccount}
                  onClick={(event) => {
                    event.preventDefault();
                    void handleDeleteAccount();
                  }}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  {deletingAccount ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
                  {deletingAccount ? "Deleting account…" : "Delete account permanently"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      </Card>
    </div>
  );
}
