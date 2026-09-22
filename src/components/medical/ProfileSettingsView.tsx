import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { User, Save, Key, Shield, Mail, Loader2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { validatePassword } from "@/lib/passwordPolicy";
import { PasswordStrengthIndicator } from "@/components/auth/PasswordStrengthIndicator";
import { PasswordInput } from "@/components/auth/PasswordInput";
import type { ViewType } from "@/types/medical";

const SPECIALTIES = [
  "Family Medicine",
  "Internal Medicine",
  "Pediatrics",
  "Cardiology",
  "Dermatology",
  "Neurology",
  "Orthopedics",
  "Psychiatry",
  "Surgery",
  "Emergency Medicine",
  "Obstetrics & Gynecology",
  "Radiology",
  "Anesthesiology",
  "Pathology",
  "Other",
];

export function ProfileSettingsView({ onNavigate, onReplayWorkflowTour }: { onNavigate?: (view: ViewType) => void; onReplayWorkflowTour?: () => void }) {
  const { user } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [isEmailLoading, setIsEmailLoading] = useState(false);
  const [profile, setProfile] = useState({
    fullName: "",
    specialty: "",
    licenseNumber: "",
  });
  const [passwords, setPasswords] = useState({
    current: "",
    new: "",
    confirm: "",
  });
  const [newEmail, setNewEmail] = useState("");
  const [showEmailChange, setShowEmailChange] = useState(false);

  useEffect(() => {
    if (user) fetchProfile();
  }, [user]);

  const fetchProfile = async () => {
    if (!user) return;
    const { data } = await api
      .from('profiles')
      .select('*')
      .eq('user_id', user.id)
      .single();

    if (data) {
      setProfile({
        fullName: data.full_name || "",
        specialty: data.specialty || "",
        licenseNumber: data.license_number || "",
      });
    }
  };

  const handleSaveProfile = async () => {
    if (!user) return;
    setIsLoading(true);

    const { error } = await api
      .from('profiles')
      .update({
        full_name: profile.fullName,
        specialty: profile.specialty,
        license_number: profile.licenseNumber,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', user.id);

    if (error) {
      toast.error("Failed to update profile");
    } else {
      toast.success("Profile updated successfully");
    }
    setIsLoading(false);
  };

  const handleChangePassword = async () => {
    if (passwords.new !== passwords.confirm) {
      toast.error("New passwords do not match");
      return;
    }
    const passwordError = validatePassword(passwords.new);
    if (passwordError) {
      toast.error(passwordError);
      return;
    }

    setIsLoading(true);
    const { error } = await api.auth.updateUser({
      password: passwords.new,
    });

    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Password updated successfully");
      setPasswords({ current: "", new: "", confirm: "" });
    }
    setIsLoading(false);
  };

  const handleChangeEmail = async () => {
    if (!newEmail.trim()) {
      toast.error("Please enter a new email address");
      return;
    }

    if (newEmail === user?.email) {
      toast.error("New email must be different from current email");
      return;
    }

    setIsEmailLoading(true);
    try {
      // PATCH /auth/user has no email-change path — no re-verification mail, no
      // write to the address on file — so the adapter refuses this outright
      // (email_change_unsupported) instead of returning a 200 that changed
      // nothing. The success branch below is therefore unreachable today; it is
      // left in place because it is what should run once the server grows the
      // route, and deleting it would only have to be rewritten then.
      const { error } = await api.auth.updateUser({
        email: newEmail.trim(),
      });

      if (error) {
        toast.error(error.message);
      } else {
        toast.success("Verification email sent to your new address. Please check your inbox.");
        setNewEmail("");
        setShowEmailChange(false);
      }
    } finally {
      setIsEmailLoading(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col p-4 md:p-6 overflow-y-auto">
      {onReplayWorkflowTour && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Help</CardTitle>
            <CardDescription>Replay the first-login walkthrough of the GPTDoc consultation workflow.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button type="button" variant="outline" onClick={onReplayWorkflowTour}>
              Show workflow tour
            </Button>
          </CardContent>
        </Card>
      )}
      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div><h1 className="text-2xl font-bold text-foreground">Settings</h1><p className="text-muted-foreground">Manage your profile, preferences and account security</p></div>
        <div className="flex flex-wrap rounded-lg border border-border bg-muted/40 p-1" aria-label="Settings sections"><Button size="sm" variant="secondary">Profile</Button><Button size="sm" variant="ghost" onClick={() => onNavigate?.("security-settings")}>Security</Button><Button size="sm" variant="ghost" onClick={() => document.getElementById("integrations")?.scrollIntoView({ behavior: "smooth" })}>Integrations</Button><Button size="sm" variant="ghost" onClick={() => onNavigate?.("subscription")}>Subscription</Button></div>
      </div>

      <div className="w-full space-y-6">
        {/* Profile Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <User className="w-5 h-5 text-primary" />
              Profile Information
            </CardTitle>
            <CardDescription>Update your personal and professional details</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Email</Label>
              {!showEmailChange ? (
                <div className="flex gap-2">
                  <Input value={user?.email || ""} disabled className="bg-muted flex-1" />
                  <Button variant="outline" onClick={() => setShowEmailChange(true)}>
                    <Mail className="w-4 h-4 mr-2" />
                    Change
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <Input
                    type="email"
                    placeholder="Enter new email address"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button 
                      variant="medical" 
                      onClick={handleChangeEmail} 
                      disabled={isEmailLoading}
                      className="flex-1"
                    >
                      {isEmailLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        "Send Verification"
                      )}
                    </Button>
                    <Button 
                      variant="outline" 
                      onClick={() => {
                        setShowEmailChange(false);
                        setNewEmail("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Changing the address on file is not supported by the API
                    server yet, so this reports that rather than silently
                    keeping your old address. Ask an administrator to change it.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label>Full Name</Label>
              <Input
                placeholder="Dr. John Smith"
                value={profile.fullName}
                onChange={(e) => setProfile(prev => ({ ...prev, fullName: e.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <Label>Specialty</Label>
              <Select 
                value={profile.specialty} 
                onValueChange={(value) => setProfile(prev => ({ ...prev, specialty: value }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select your specialty" />
                </SelectTrigger>
                <SelectContent>
                  {SPECIALTIES.map((specialty) => (
                    <SelectItem key={specialty} value={specialty}>
                      {specialty}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>License Number</Label>
              <Input
                placeholder="Not provided"
                value={profile.licenseNumber}
                disabled
                className="w-full bg-muted"
              />
              <p className="text-xs text-muted-foreground">Your professional registration number is verified and cannot be changed here. Contact support if it needs correction.</p>
            </div>

            <Button variant="medical" className="w-full" onClick={handleSaveProfile} disabled={isLoading}>
              <Save className="w-4 h-4 mr-2" />
              Update Profile
            </Button>
          </CardContent>
        </Card>

        {/* Change Password */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Key className="w-5 h-5 text-primary" />
              Change Password
            </CardTitle>
            <CardDescription>Update your account password</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>New Password</Label>
              <PasswordInput placeholder="Enter new password" value={passwords.new} onChange={(e) => setPasswords(prev => ({ ...prev, new: e.target.value }))} autoComplete="new-password" toggleLabel="Show or hide new password" />
              <PasswordStrengthIndicator password={passwords.new} />
            </div>

            <div className="space-y-2">
              <Label>Confirm New Password</Label>
              <PasswordInput placeholder="Confirm new password" value={passwords.confirm} onChange={(e) => setPasswords(prev => ({ ...prev, confirm: e.target.value }))} autoComplete="new-password" toggleLabel="Show or hide confirm password" />
            </div>

            <Button variant="outline" onClick={handleChangePassword} disabled={isLoading || !passwords.new}>
              <Shield className="w-4 h-4 mr-2" />
              Update Password
            </Button>
          </CardContent>
        </Card>

      {/* OSCAR settings hidden for V1 launch */}

        {/* Account Info */}
        <Card>
          <CardHeader>
            <CardTitle>Account Information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Account ID</span>
              <span className="font-mono text-xs">{user?.id?.slice(0, 8)}...</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Created</span>
              <span>{user?.created_at ? new Date(user.created_at).toLocaleDateString() : '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Last Sign In</span>
              <span>{user?.last_sign_in_at ? new Date(user.last_sign_in_at).toLocaleDateString() : '—'}</span>
            </div>
          </CardContent>
        </Card>

        <Card className="border-destructive/30">
          <CardHeader>
            <CardTitle className="text-base text-destructive">Delete your GPTDoc account</CardTitle>
            <CardDescription>Permanently remove your account and associated data from GPTDoc.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button type="button" variant="destructive" className="w-full" onClick={() => onNavigate?.("security-settings")}>
              Go to Delete Account
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
