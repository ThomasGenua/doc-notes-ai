import { practiceFeatures } from '@/lib/jurisdiction';
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { User, Save, Mail, Loader2, Globe } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspaceRegion } from '@/hooks/useWorkspaceRegion';
import { WorkspaceRegionSetting } from './WorkspaceResources';
import { jurisdictionOf, type JurisdictionCode } from '@/lib/jurisdiction';
import { useCountry } from "@/hooks/useCountry";
import { useDemoMode } from "@/hooks/useDemoMode";
import { useScribeOnboarding } from "@/hooks/useScribeOnboarding";
import { toast } from "sonner";
import { fetchAccount, type SessionUser } from "@/lib/api/client";
import { fetchOwnListing, saveOwnListing, type DirectoryListing } from "@/lib/findCare";
import { PROVINCIAL_REGISTRIES } from "@/lib/provincialRegistries";
import { useUiTranslation } from '@/hooks/useUiTranslation';

import { usePracticeJurisdiction } from '@/hooks/usePracticeJurisdiction';
import { validNpi } from '@/lib/usFormats';
import { PracticeCountrySettings } from "./PracticeCountrySettings";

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

/** The countries a profile can hold (profiles.country's CHECK). */
type ProfileCountry = JurisdictionCode;

export function ProfileSettingsView() {
  const ui = useUiTranslation();
  const usPractice = practiceFeatures(usePracticeJurisdiction().code).usesUsDemographics;
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const region = useWorkspaceRegion();
  const { setCountry } = useCountry();
  const scribeSetup = useScribeOnboarding();
  const [isLoading, setIsLoading] = useState(false);
  const [isEmailLoading, setIsEmailLoading] = useState(false);
  const [savedCountry, setSavedCountry] = useState<ProfileCountry>('CA');
  const [profile, setProfile] = useState({
    fullName: "",
    specialty: "",
    licenseNumber: "",
    individualNpi: "",
    country: "CA" as ProfileCountry,
  });
  // Password changes live on the Security screen only. This screen had a
  // second form, with no current-password field at all.
  const [account, setAccount] = useState<SessionUser | null>(null);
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
  // Saving is blocked until the stored listing has been read. The form starts
  // unchecked, so a failed read left a listed clinician looking unlisted — and
  // saving that form unlisted them.
  const [listingState, setListingState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [listingAttempt, setListingAttempt] = useState(0);
  const userId = user?.id;

  useEffect(() => {
    if (!userId || isDemoMode) return;
    let cancelled = false;
    setListingState('loading');
    void (async () => {
      try {
        // No row yet comes back as an empty, unlisted listing, not an error.
        const existing = await fetchOwnListing();
        if (cancelled) return;
        setListing(existing);
        setListingState('loaded');
      } catch {
        if (!cancelled) setListingState('failed');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, isDemoMode, listingAttempt]);

  useEffect(() => {
    if (!userId || isDemoMode) return;
    let cancelled = false;
    void fetchAccount().then(({ data }) => {
      if (!cancelled && data) setAccount(data);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, isDemoMode]);

  const handleSaveListing = async () => {
    if (listingState !== 'loaded') return;
    setIsListingLoading(true);
    try {
      const saved = await saveOwnListing(listing);
      setListing(saved);
      toast.success(
        saved.listed_publicly
          ? ui("You're now listed in the public doctor directory")
          : ui("Directory listing updated"),
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : ui("Could not save your directory listing"));
    } finally {
      setIsListingLoading(false);
    }
  };

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void supabase.from('profiles').select('*').eq('user_id', userId).maybeSingle().then(({data}) => {
      if (cancelled || !data) return;
      setSavedCountry(jurisdictionOf(data.country).code);
      setProfile({
        fullName: data.full_name || "",
        specialty: data.specialty || "",
        individualNpi: data.individual_npi || "",
        licenseNumber: data.license_number || "",
        country: jurisdictionOf(data.country).code,
      });
    });
    return () => { cancelled = true; };
  }, [userId]);

  const handleSaveProfile = async () => {
    if (!user) return;
    if (usPractice && profile.individualNpi && !validNpi(profile.individualNpi)) { toast.error(ui("Check the 10-digit NPI.")); return; }
    setIsLoading(true);

    const { error } = await supabase
      .from('profiles')
      .update({
        full_name: profile.fullName,
        specialty: profile.specialty,
        license_number: profile.licenseNumber,
        ...(usPractice ? { individual_npi: profile.individualNpi || null } : {}),
        country: profile.country,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', user.id);

    if (error) {
      toast.error(ui("Failed to update profile"));
    } else {
      // Units and formats follow at once, without waiting for a sign-in.
      if (!usPractice || savedCountry !== profile.country) setCountry(profile.country, false);
      setSavedCountry(profile.country);
      region.reload();
      toast.success(ui("Profile updated successfully"));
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
          {/* Only while setup is unfinished. A completed setup shows a page
              that sends the clinician straight back here to make changes. */}
          {!isDemoMode && scribeSetup.data?.status !== 'completed' && (
            <Button variant="outline" asChild><a href="/setup">{ui("Revisit scribe setup")}</a></Button>
          )}
          {!isDemoMode && region.clinicalRegion === 'CA' && import.meta.env.VITE_OSCAR_TEST_MODE_ENABLED === 'true' && <Button variant="outline" asChild><a href="/oscar/filing">{ui("OSCAR filing")}</a></Button>}
          <Button variant="outline" asChild><a href="/practice">{ui("Practice an encounter")}</a></Button>
        </div>
        <p className="text-muted-foreground">{ui("Manage your account and preferences")}</p>
      </div>

      <div className="max-w-2xl space-y-6">
        {!isDemoMode && <WorkspaceRegionSetting/>}
        {!isDemoMode && <PracticeCountrySettings />}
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
              <Label htmlFor="profile-email">{ui("Email")}</Label>
              {!showEmailChange ? (
                <div className="flex gap-2">
                  <Input id="profile-email" value={user?.email || ""} disabled className="bg-muted flex-1" />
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
              <Label htmlFor="profile-specialty">{ui("Specialty")}</Label>
              <Select 
                value={profile.specialty} 
                onValueChange={(value) => setProfile(prev => ({ ...prev, specialty: value }))}
              >
                <SelectTrigger id="profile-specialty">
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
              <Label htmlFor="profile-country">{ui("Country / Region")}</Label>
              <Select
                value={profile.country}
                onValueChange={(value: ProfileCountry) => setProfile(prev => ({ ...prev, country: value }))}
              >
                <SelectTrigger id="profile-country">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="CA">{ui("Canada")}</SelectItem>
                  <SelectItem value="US">{ui("United States")}</SelectItem>
                  <SelectItem value="GB">{ui("United Kingdom")}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{ui("Your profile sets display units. Your practice sets its billing jurisdiction.")}</p>
            </div>

            <div className="space-y-2">
              <Label>{ui("License Number")}</Label>
              <Input
                placeholder={ui("MD-12345")}
                value={profile.licenseNumber}
                onChange={(e) => setProfile(prev => ({ ...prev, licenseNumber: e.target.value }))}
              />
            </div>

            {usPractice && <div><Label htmlFor="individual-npi">{ui("Individual NPI")}</Label>
              <Input id="individual-npi" maxLength={10} value={profile.individualNpi} onChange={e => setProfile({...profile, individualNpi: e.target.value})} /></div>}
            <Button variant="medical" onClick={handleSaveProfile} disabled={isLoading}>
              <Save className="w-4 h-4 mr-2" />
              {ui("Save Profile")}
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
              {ui("Let people using the public doctor directory find you. Nothing here is visible to anyone until you turn this on.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {listingState === 'failed' && (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
                <span className="flex-1">
                  {ui("Your directory listing could not be loaded, so it cannot be changed yet. Nothing about your listing has been changed.")}
                </span>
                <Button variant="outline" size="sm" onClick={() => setListingAttempt((n) => n + 1)}>
                  {ui("Retry")}
                </Button>
              </div>
            )}
            {listingState === 'loading' && !isDemoMode && (
              <p role="status" className="text-sm text-muted-foreground">{ui("Loading")}</p>
            )}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                disabled={listingState !== 'loaded'}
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
                    <Label htmlFor="listing-specialty">{ui("Specialty")}</Label>
                    <Select
                      value={listing.specialty}
                      onValueChange={(value) => setListing((prev) => ({ ...prev, specialty: value }))}
                    >
                      <SelectTrigger id="listing-specialty"><SelectValue placeholder={ui("Select specialty")} /></SelectTrigger>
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
                  <Label>{ui("Public contact link (booking page or website)")}</Label>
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

            <Button variant="medical" onClick={handleSaveListing} disabled={isListingLoading || listingState !== 'loaded'}>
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
              <span>{account?.created_at ? new Date(account.created_at).toLocaleDateString() : '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">{ui("Last Sign In")}</span>
              <span>{account?.last_sign_in_at ? new Date(account.last_sign_in_at).toLocaleDateString() : '—'}</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
