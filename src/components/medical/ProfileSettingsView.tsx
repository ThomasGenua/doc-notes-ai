import { useAccountCapabilities } from '@/lib/accountCapabilities';
import { useEffect, useState } from "react";
import { WorkspaceTitle } from "./WorkspaceTitle";
import { Save, User, Settings } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api/client";
import type { ViewType } from "@/types/medical";
import { AccountSettingsTabs } from "./AccountSettingsTabs";

const SPECIALTIES = [
  "Family Medicine", "Internal Medicine", "Pediatrics", "Cardiology",
  "Dermatology", "Neurology", "Orthopedics", "Psychiatry", "Surgery",
  "Emergency Medicine", "Obstetrics & Gynecology", "Radiology",
  "Anesthesiology", "Pathology", "Other",
];

export function ProfileSettingsView({ onNavigate }: { onNavigate?: (view: ViewType) => void }) {
  const { user } = useAuth();
  const { professionalProfile } = useAccountCapabilities();
  const [isLoading, setIsLoading] = useState(false);
  const [profile, setProfile] = useState({
    fullName: "",
    specialty: "",
    licenseNumber: "",
  });

  useEffect(() => {
    if (!user) return;
    void (async () => {
      const { data } = await api.from("profiles").select("*").eq("user_id", user.id).single();
      if (!data) return;
      setProfile({
        fullName: data.full_name || "",
        specialty: data.specialty || "",
        licenseNumber: data.license_number || "",
      });
    })();
  }, [user]);

  const handleSaveProfile = async () => {
    if (!user) return;
    setIsLoading(true);
    const { error } = await api
      .from("profiles")
      .update({
        full_name: profile.fullName,
        ...(professionalProfile ? { specialty: profile.specialty } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", user.id);
    setIsLoading(false);
    if (error) toast.error(error.message || "Failed to update profile");
    else toast.success("Profile updated successfully");
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <WorkspaceTitle icon={Settings} tone="tone-violet" title="Settings" description="Manage your professional profile and account details." />
        <AccountSettingsTabs active="profile" onNavigate={onNavigate} />
      </div>

      <div className="grid w-full max-w-6xl content-start items-start gap-5 xl:grid-cols-[1.25fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="icon-chip tone-mint size-10"><User className="size-5" /></span>
              Profile Information
            </CardTitle>
            <CardDescription>Update the professional details shown in GPTDoc.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="profile-name">Full name</Label>
              <Input
                id="profile-name"
                value={profile.fullName}
                onChange={(event) => setProfile((current) => ({ ...current, fullName: event.target.value }))}
              />
            </div>
            {professionalProfile && <><div className="space-y-2">
              <Label>Specialty</Label>
              <Select
                value={profile.specialty}
                onValueChange={(value) => setProfile((current) => ({ ...current, specialty: value }))}
              >
                <SelectTrigger><SelectValue placeholder="Select your specialty" /></SelectTrigger>
                <SelectContent>
                  {SPECIALTIES.map((specialty) => <SelectItem key={specialty} value={specialty}>{specialty}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="profile-license">Licence or registration number</Label>
              <Input id="profile-license" value={profile.licenseNumber} disabled className="bg-muted" />
              <p className="text-xs text-muted-foreground">
                This verified value cannot be changed here. Contact support if it needs correction.
              </p>
            </div></>}
            <Button variant="medical" onClick={() => void handleSaveProfile()} disabled={isLoading}>
              <Save className="mr-2 h-4 w-4" />
              {isLoading ? "Saving…" : "Save profile"}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Account Information</CardTitle>
            <CardDescription>Information currently associated with your signed-in account.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <p className="text-muted-foreground">Account email</p>
              <p className="mt-1 break-all font-medium">{user?.email || "Not available"}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Full name</p>
              <p className="mt-1 font-medium">{profile.fullName || "Not provided"}</p>
            </div>
            {professionalProfile ? <><div>
              <p className="text-muted-foreground">Specialty</p>
              <p className="mt-1 font-medium">{profile.specialty || "Not provided"}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Licence or registration</p>
              <p className="mt-1 font-medium">{profile.licenseNumber || "Not provided"}</p>
            </div></> : <>
              <div><p className="text-muted-foreground">Job title</p><p className="mt-1 font-medium">{String(user?.user_metadata?.job_title || "Not provided")}</p></div>
              <div><p className="text-muted-foreground">Clinic or organisation</p><p className="mt-1 font-medium">{String(user?.user_metadata?.organization_name || "Not provided")}</p></div>
            </>}
            <div className="sm:col-span-2">
              <p className="text-muted-foreground">Account ID</p>
              <p className="mt-1 break-all font-mono text-xs">{user?.id || "Not available"}</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
