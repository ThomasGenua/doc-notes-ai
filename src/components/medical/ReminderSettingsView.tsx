import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Bell, MessageSquare, Mail, Clock, Save } from "lucide-react";
import { toast } from "sonner";
import { apiGet, apiPut } from "@/lib/api/client";

/**
 * The reminder policy the hourly job reads.
 *
 * This screen used to write to browser storage and report success; no job read
 * it and no patient was ever contacted. It now saves through PUT /reminders/settings
 * and only says "saved" after that response says the row was written. There is
 * no optimistic success: a failed save leaves the previous saved state on
 * screen and an error the clinician can read.
 */

interface ReminderSettings {
  enabled: boolean;
  visitReminderHoursBefore: number;
  portalMessageNudge: boolean;
  followUpNudge: boolean;
  includeClinicName: boolean;
  channel: 'email';
  updatedAt: string | null;
}

interface ReminderSettingsResponse {
  practice: { id: string; name: string } | null;
  saved: boolean;
  settings: ReminderSettings;
}

const DEFAULTS: ReminderSettings = {
  enabled: false,
  visitReminderHoursBefore: 48,
  portalMessageNudge: false,
  followUpNudge: false,
  includeClinicName: false,
  channel: 'email',
  updatedAt: null,
};

export function ReminderSettingsView() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [practice, setPractice] = useState<ReminderSettingsResponse['practice']>(null);
  const [saved, setSaved] = useState(false);
  const [settings, setSettings] = useState<ReminderSettings>(DEFAULTS);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    void apiGet<ReminderSettingsResponse>('/reminders/settings').then((result) => {
      if (!active) return;
      setLoading(false);
      if (result.error || !result.data) {
        setLoadError(result.error?.message ?? 'Could not load reminder settings');
        return;
      }
      setPractice(result.data.practice);
      setSaved(result.data.saved);
      setSettings({ ...DEFAULTS, ...result.data.settings });
    });
    return () => {
      active = false;
    };
  }, [reload]);

  async function handleSave() {
    setSaving(true);
    setSaveError(null);
    const result = await apiPut<ReminderSettingsResponse>('/reminders/settings', {
      enabled: settings.enabled,
      visitReminderHoursBefore: settings.visitReminderHoursBefore,
      portalMessageNudge: settings.portalMessageNudge,
      followUpNudge: settings.followUpNudge,
      includeClinicName: settings.includeClinicName,
      channel: settings.channel,
    });
    setSaving(false);
    if (result.error || !result.data) {
      const message = result.error?.message ?? 'Could not save reminder settings';
      setSaveError(message);
      toast.error(message);
      return;
    }
    setPractice(result.data.practice);
    setSaved(true);
    setSettings({ ...DEFAULTS, ...result.data.settings });
    toast.success('Reminder settings saved');
  }

  if (loading) {
    return (
      <div className="flex-1 flex flex-col p-6">
        <p role="status" className="text-muted-foreground">Loading reminder settings…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex-1 flex flex-col p-6">
        <div role="alert" className="rounded-md border border-destructive/40 p-4">
          <p className="font-medium">{loadError}</p>
          <p className="text-sm text-muted-foreground">
            Nothing was changed. Retry before relying on these settings.
          </p>
          <Button className="mt-3" variant="outline" onClick={() => setReload((n) => n + 1)}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const noPractice = !practice;

  return (
    <div className="flex-1 flex flex-col p-6 overflow-y-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Appointment Reminders</h1>
          <p className="text-muted-foreground">
            {practice ? `Email reminders for ${practice.name}` : 'Configure email reminders'}
          </p>
        </div>
        <Button variant="medical" onClick={handleSave} disabled={saving || noPractice}>
          <Save className="w-4 h-4 mr-2" />
          {saving ? 'Saving…' : 'Save Settings'}
        </Button>
      </div>

      <div className="max-w-3xl space-y-6">
        {noPractice && (
          <div role="alert" className="rounded-md border border-amber-500/40 p-4 text-sm">
            Link this account to a practice before saving reminder settings. Nothing is sent from
            an account with no saved policy.
          </div>
        )}

        {saveError && (
          <div role="alert" className="rounded-md border border-destructive/40 p-4 text-sm">
            {saveError} Nothing was changed.
          </div>
        )}

        {saved && !saveError && (
          <p className="text-sm text-muted-foreground">
            These settings are saved and the hourly reminder job will use them.
          </p>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bell className="w-5 h-5 text-primary" />
              Reminder System
            </CardTitle>
            <CardDescription>Enable or disable all reminder emails</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div>
                <p className="font-medium">Enable reminders</p>
                <p className="text-sm text-muted-foreground">
                  Send reminder emails to patients with an address on file
                </p>
              </div>
              <Switch
                checked={settings.enabled}
                onCheckedChange={(checked) => setSettings((prev) => ({ ...prev, enabled: checked }))}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Notification Channel</CardTitle>
            <CardDescription>Email is the only channel this deployment sends</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between p-4 border rounded-lg">
              <div className="flex items-center gap-3">
                <Mail className="w-5 h-5 text-primary" />
                <div>
                  <p className="font-medium">Email</p>
                  <p className="text-sm text-muted-foreground">
                    No SMS, push notification or third-party analytics is sent.
                  </p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {settings.enabled && (
          <>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Clock className="w-5 h-5 text-primary" />
                  Visit Reminder Window
                </CardTitle>
                <CardDescription>
                  How many hours before an appointment the reminder is sent (24 to 168)
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                <Label htmlFor="visit-reminder-hours">Hours before the visit</Label>
                <Input
                  id="visit-reminder-hours"
                  type="number"
                  min={24}
                  max={168}
                  value={settings.visitReminderHoursBefore}
                  onChange={(event) =>
                    setSettings((prev) => ({
                      ...prev,
                      visitReminderHoursBefore: Number(event.target.value),
                    }))
                  }
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <MessageSquare className="w-5 h-5 text-primary" />
                  Portal and Follow-up Nudges
                </CardTitle>
                <CardDescription>
                  These emails name only that there is something to see. They never contain a
                  message, a diagnosis, a visit reason or a provider name.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between p-4 border rounded-lg">
                  <div>
                    <p className="font-medium">New portal message</p>
                    <p className="text-sm text-muted-foreground">
                      At most one nudge per patient every 24 hours.
                    </p>
                  </div>
                  <Switch
                    checked={settings.portalMessageNudge}
                    onCheckedChange={(checked) =>
                      setSettings((prev) => ({ ...prev, portalMessageNudge: checked }))
                    }
                  />
                </div>
                <div className="flex items-center justify-between p-4 border rounded-lg">
                  <div>
                    <p className="font-medium">Overdue follow-up booking</p>
                    <p className="text-sm text-muted-foreground">
                      At most one nudge per patient every 7 days.
                    </p>
                  </div>
                  <Switch
                    checked={settings.followUpNudge}
                    onCheckedChange={(checked) =>
                      setSettings((prev) => ({ ...prev, followUpNudge: checked }))
                    }
                  />
                </div>
                <div className="flex items-center justify-between p-4 border rounded-lg">
                  <div>
                    <p className="font-medium">Include the clinic name</p>
                    <p className="text-sm text-muted-foreground">
                      Off by default. The clinic name is the only practice detail an email may
                      carry, and only when you turn this on.
                    </p>
                  </div>
                  <Switch
                    checked={settings.includeClinicName}
                    onCheckedChange={(checked) =>
                      setSettings((prev) => ({ ...prev, includeClinicName: checked }))
                    }
                  />
                </div>
              </CardContent>
            </Card>
          </>
        )}

        <p className="text-sm text-muted-foreground">
          Every reminder email includes a one-click unsubscribe link that works without signing
          in. A patient who unsubscribes is not emailed again, even if these settings stay on.
        </p>
      </div>
    </div>
  );
}
