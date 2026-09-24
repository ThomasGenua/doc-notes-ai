import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { User, Save, Key, Shield, Mail, Loader2, Globe } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { validatePassword } from "@/lib/passwordPolicy";
import { PasswordStrengthIndicator } from "@/components/auth/PasswordStrengthIndicator";
import { fetchOwnListing, saveOwnListing, type DirectoryListing } from "@/lib/findCare";
import { PROVINCIAL_REGISTRIES } from "@/lib/provincialRegistries";
import { useUiTranslation } from '@/hooks/useUiTranslation';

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

export function ProfileSettingsView() {
  const ui = useUiTranslation();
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

  const [listing, setListing] = useState<DirectoryListing>({
    listed_publicly: false,
    display_name: "",
    specialty: "",
    city: "",
    region: "",
    accepting_new_patients: true,
    contact_url: "",
    bio: "",
  });
  const [isListingLoading, setIsListingLoading] = useState(false);

  useEffect(() => {
    if (!user) return;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;
        const existing = await fetchOwnListing(session.access_token);
        setListing(existing);
      } catch {
        // No listing yet is the common case for every physician who has not
        // opted in, and is not worth a toast on a settings page nobody has
        // touched yet.
      }
    })();
  }, [user]);

  const handleSaveListing = async () => {
    setIsListingLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        toast.error(ui("Please sign in again to save your directory listing"));
        return;
      }
      const saved = await saveOwnListing(session.access_token, listing);
      setListing(saved);
      toast.success(
        saved.listed_publicly
          ? "You're now listed in the public doctor directory"
          : "Directory listing updated",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save your directory listing");
    } finally {
      setIsListingLoading(false);
    }
  };

  useEffect(() => {
    if (user) fetchProfile();
  }, [user]);

  const fetchProfile = async () => {
    if (!user) return;
    const { data } = await supabase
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

    const { error } = await supabase
      .from('profiles')
      .update({
        full_name: profile.fullName,
        specialty: profile.specialty,
        license_number: profile.licenseNumber,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', user.id);

    if (error) {
      toast.error(ui("Failed to update profile"));
    } else {
      toast.success(ui("Profile updated successfully"));
    }
    setIsLoading(false);
  };

  const handleChangePassword = async () => {
    if (passwords.new !== passwords.confirm) {
      toast.error(ui("New passwords do not match"));
      return;
    }
    const passwordError = validatePassword(passwords.new);
    if (passwordError) {
      toast.error(passwordError);
      return;
    }

    setIsLoading(true);
    const { error } = await supabase.auth.updateUser({
      password: passwords.new,
    });

    if (error) {
      toast.error(error.message);
    } else {
      toast.success(ui("Password updated successfully"));
      setPasswords({ current: "", new: "", confirm: "" });
    }
    setIsLoading(false);
  };

  const handleChangeEmail = async () => {
    if (!newEmail.trim()) {
      toast.error(ui("Please enter a new email address"));
      return;
    }

    if (newEmail === user?.email) {
      toast.error(ui("New email must be different from current email"));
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
      const { error } = await supabase.auth.updateUser({
        email: newEmail.trim(),
      });

      if (error) {
        toast.error(error.message);
      } else {
        toast.success(ui("Verification email sent to your new address. Please check your inbox."));
        setNewEmail("");
        setShowEmailChange(false);
      }
    } finally {
      setIsEmailLoading(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground">{ui("Profile Settings")}</h1>
        <div className="flex flex-wrap gap-3 my-3">
          <Button variant="outline" asChild><a href="/setup">{ui("Revisit scribe setup")}</a></Button>
          <Button variant="outline" asChild><a href="/practice">{ui("Practice an encounter")}</a></Button>
        </div>
        <p className="text-muted-foreground">{ui("Manage your account and preferences")}</p>
      </div>

      <div className="max-w-2xl space-y-6">
        {/* Profile Information */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <User className="w-5 h-5 text-primary" />
              {ui("Profile Information")}
            </CardTitle>
            <CardDescription>{ui("Update your personal and professional details")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>{ui("Email")}</Label>
              {!showEmailChange ? (
                <div className="flex gap-2">
                  <Input value={user?.email || ""} disabled className="bg-muted flex-1" />
                  <Button variant="outline" onClick={() => setShowEmailChange(true)}>
                    <Mail className="w-4 h-4 mr-2" />
                    {ui("Change")}
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <Input
                    type="email"
                    placeholder={ui("Enter new email address")}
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
                        ui("Send Verification")
                      )}
                    </Button>
                    <Button 
                      variant="outline" 
                      onClick={() => {
                        setShowEmailChange(false);
                        setNewEmail("");
                      }}
                    >
                      {ui("Cancel")}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {ui("Changing the address on file is not supported by the API server yet, so this reports that rather than silently keeping your old address. Ask an administrator to change it.")}
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label>{ui("Full Name")}</Label>
              <Input
                placeholder={ui("Dr. John Smith")}
                value={profile.fullName}
                onChange={(e) => setProfile(prev => ({ ...prev, fullName: e.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <Label>{ui("Specialty")}</Label>
              <Select 
                value={profile.specialty} 
                onValueChange={(value) => setProfile(prev => ({ ...prev, specialty: value }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder={ui("Select your specialty")} />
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
              <Label>{ui("License Number")}</Label>
              <Input
                placeholder={ui("MD-12345")}
                value={profile.licenseNumber}
                onChange={(e) => setProfile(prev => ({ ...prev, licenseNumber: e.target.value }))}
              />
            </div>

            <Button variant="medical" onClick={handleSaveProfile} disabled={isLoading}>
              <Save className="w-4 h-4 mr-2" />
              {ui("Save Profile")}
            </Button>
          </CardContent>
        </Card>

        {/* Change Password */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Key className="w-5 h-5 text-primary" />
              {ui("Change Password")}
            </CardTitle>
            <CardDescription>{ui("Update your account password")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>{ui("New Password")}</Label>
              <Input
                type="password"
                placeholder={ui("Enter new password")}
                value={passwords.new}
                onChange={(e) => setPasswords(prev => ({ ...prev, new: e.target.value }))}
              />
              <PasswordStrengthIndicator password={passwords.new} />
            </div>

            <div className="space-y-2">
              <Label>{ui("Confirm New Password")}</Label>
              <Input
                type="password"
                placeholder={ui("Confirm new password")}
                value={passwords.confirm}
                onChange={(e) => setPasswords(prev => ({ ...prev, confirm: e.target.value }))}
              />
            </div>

            <Button variant="outline" onClick={handleChangePassword} disabled={isLoading || !passwords.new}>
              <Shield className="w-4 h-4 mr-2" />
              {ui("Update Password")}
            </Button>
          </CardContent>
        </Card>

        {/* Public Doctor Directory */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Globe className="w-5 h-5 text-primary" />
              {ui("Public Doctor Directory")}
            </CardTitle>
            <CardDescription>
              {ui("Let people using the free symptom-checker and doctor-search tool find you. Nothing here is visible to anyone until you turn this on.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={listing.listed_publicly}
                onCheckedChange={(checked) =>
                  setListing((prev) => ({ ...prev, listed_publicly: checked === true }))
                }
              />
              {ui("List me publicly")}
            </label>

            {listing.listed_publicly && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>{ui("Display Name")}</Label>
                    <Input
                      placeholder={ui("Dr. Jane Smith")}
                      value={listing.display_name}
                      onChange={(e) => setListing((prev) => ({ ...prev, display_name: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{ui("Specialty")}</Label>
                    <Select
                      value={listing.specialty}
                      onValueChange={(value) => setListing((prev) => ({ ...prev, specialty: value }))}
                    >
                      <SelectTrigger><SelectValue placeholder={ui("Select specialty")} /></SelectTrigger>
                      <SelectContent>
                        {SPECIALTIES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>{ui("City")}</Label>
                    <Input
                      value={listing.city}
                      onChange={(e) => setListing((prev) => ({ ...prev, city: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{ui("Province / Territory")}</Label>
                    <Select
                      value={listing.region}
                      onValueChange={(value) => setListing((prev) => ({ ...prev, region: value }))}
                    >
                      <SelectTrigger><SelectValue placeholder={ui("Select province")} /></SelectTrigger>
                      <SelectContent>
                        {PROVINCIAL_REGISTRIES.map((r) => (
                          <SelectItem key={r.code} value={r.code}>{r.nameEn}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={listing.accepting_new_patients}
                    onCheckedChange={(checked) =>
                      setListing((prev) => ({ ...prev, accepting_new_patients: checked === true }))
                    }
                  />
                  {ui("Accepting new patients")}
                </label>

                <div className="space-y-2">
                  <Label>{ui("Public Contact (booking link, phone, or website)")}</Label>
                  <Input
                    placeholder="https://..."
                    value={listing.contact_url}
                    onChange={(e) => setListing((prev) => ({ ...prev, contact_url: e.target.value }))}
                  />
                  <p className="text-xs text-muted-foreground">
                    {ui("Shown to the public instead of your account email, which is never published.")}
                  </p>
                </div>

                <div className="space-y-2">
                  <Label>{ui("Short Bio (optional)")}</Label>
                  <Textarea
                    maxLength={1000}
                    value={listing.bio}
                    onChange={(e) => setListing((prev) => ({ ...prev, bio: e.target.value }))}
                  />
                </div>
              </>
            )}

            <Button variant="medical" onClick={handleSaveListing} disabled={isListingLoading}>
              <Save className="w-4 h-4 mr-2" />
              {ui(isListingLoading ? "Saving..." : "Save Directory Listing")}
            </Button>
          </CardContent>
        </Card>

        {/* Account Info */}
        <Card>
          <CardHeader>
            <CardTitle>{ui("Account Information")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">{ui("Account ID")}</span>
              <span className="font-mono text-xs">{user?.id?.slice(0, 8)}...</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">{ui("Created")}</span>
              <span>{user?.created_at ? new Date(user.created_at).toLocaleDateString() : '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">{ui("Last Sign In")}</span>
              <span>{user?.last_sign_in_at ? new Date(user.last_sign_in_at).toLocaleDateString() : '—'}</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
