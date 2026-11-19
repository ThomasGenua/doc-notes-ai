import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Bell, MessageSquare, Mail, Clock, Save } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { apiGet, apiPost } from "@/lib/api/client";

interface ReminderSettings {
  enabled: boolean;
  smsEnabled: boolean;
  emailEnabled: boolean;
  timing: string[];
  smsTemplate: string;
  emailSubject: string;
  emailTemplate: string;
}

const DEFAULT_SETTINGS: ReminderSettings = {
  enabled: true,
  smsEnabled: true,
  emailEnabled: true,
  timing: ['24h', '2h'],
  smsTemplate: "Hi {patient_name}, this is a reminder of your appointment with {provider_name} on {date} at {time}. Reply CONFIRM to confirm or call us to reschedule.",
  emailSubject: "Appointment Reminder - {date}",
  emailTemplate: `Dear {patient_name},

This is a friendly reminder of your upcoming appointment:

Date: {date}
Time: {time}
Provider: {provider_name}
Location: {location}

Please arrive 15 minutes early to complete any necessary paperwork.

If you need to reschedule, please call us at {practice_phone} or reply to this email.

We look forward to seeing you!

Best regards,
{practice_name}`,
};

export function ReminderSettingsView() {
  const { user } = useAuth();
  const [settings, setSettings] = useState<ReminderSettings>(DEFAULT_SETTINGS);
  const [saving, setSaving] = useState(false);

  // These settings follow the account, not the browser: a reminder job reads
  // them from the server (physician_reminder_settings, migration 0086), and a
  // second workstation must see the same configuration. A load failure keeps
  // the defaults on screen and is reported rather than silently persisting them.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    void (async () => {
      const { data, error } = await apiGet<ReminderSettings | null>("/clinical/reminder-settings");
      if (cancelled) return;
      if (error) {
        toast.error("Could not read your reminder settings.", { description: error.message });
        return;
      }
      if (data) setSettings(data);
    })();

    return () => { cancelled = true; };
  }, [user]);

  const timingOptions = [
    { value: '1w', label: '1 week before' },
    { value: '3d', label: '3 days before' },
    { value: '48h', label: '48 hours before' },
    { value: '24h', label: '24 hours before' },
    { value: '2h', label: '2 hours before' },
    { value: '1h', label: '1 hour before' },
  ];

  const toggleTiming = (value: string) => {
    setSettings(prev => ({
      ...prev,
      timing: prev.timing.includes(value)
        ? prev.timing.filter(t => t !== value)
        : [...prev.timing, value],
    }));
  };

  const handleSave = async () => {
    if (!user) {
      toast.error("Not signed in");
      return;
    }
    setSaving(true);
    const { error } = await apiPost<ReminderSettings>("/clinical/reminder-settings", settings);
    setSaving(false);

    if (error) {
      // The settings were not saved; claiming otherwise is how a clinic comes
      // to believe reminders are configured when no job will ever send them.
      toast.error("Reminder settings were not saved.", { description: error.message });
      return;
    }
    toast.success("Reminder settings saved");
  };

  return (
    <div className="flex-1 flex flex-col p-6 overflow-y-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Appointment Reminders</h1>
          <p className="text-muted-foreground">Configure automated appointment reminders</p>
        </div>
        <Button variant="medical" onClick={handleSave} disabled={saving}>
          <Save className="w-4 h-4 mr-2" />
          Save Settings
        </Button>
      </div>

      <div className="max-w-3xl space-y-6">
        {/* Master Toggle */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bell className="w-5 h-5 text-primary" />
              Reminder System
            </CardTitle>
            <CardDescription>Enable or disable all appointment reminders</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div>
                <p className="font-medium">Enable Reminders</p>
                <p className="text-sm text-muted-foreground">
                  Send automated reminders to patients before appointments
                </p>
              </div>
              <Switch
                checked={settings.enabled}
                onCheckedChange={(checked) => setSettings(prev => ({ ...prev, enabled: checked }))}
              />
            </div>
          </CardContent>
        </Card>

        {settings.enabled && (
          <>
            {/* Channels */}
            <Card>
              <CardHeader>
                <CardTitle>Notification Channels</CardTitle>
                <CardDescription>Choose how to send reminders</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between p-4 border rounded-lg">
                  <div className="flex items-center gap-3">
                    <MessageSquare className="w-5 h-5 text-primary" />
                    <div>
                      <p className="font-medium">SMS Text Messages</p>
                      <p className="text-sm text-muted-foreground">Send reminders via text message</p>
                    </div>
                  </div>
                  <Switch
                    checked={settings.smsEnabled}
                    onCheckedChange={(checked) => setSettings(prev => ({ ...prev, smsEnabled: checked }))}
                  />
                </div>
                <div className="flex items-center justify-between p-4 border rounded-lg">
                  <div className="flex items-center gap-3">
                    <Mail className="w-5 h-5 text-primary" />
                    <div>
                      <p className="font-medium">Email</p>
                      <p className="text-sm text-muted-foreground">Send reminders via email</p>
                    </div>
                  </div>
                  <Switch
                    checked={settings.emailEnabled}
                    onCheckedChange={(checked) => setSettings(prev => ({ ...prev, emailEnabled: checked }))}
                  />
                </div>
              </CardContent>
            </Card>

            {/* Timing */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Clock className="w-5 h-5 text-primary" />
                  Reminder Timing
                </CardTitle>
                <CardDescription>When to send reminders before appointments</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {timingOptions.map(option => (
                    <Button
                      key={option.value}
                      variant={settings.timing.includes(option.value) ? "default" : "outline"}
                      size="sm"
                      onClick={() => toggleTiming(option.value)}
                    >
                      {option.label}
                    </Button>
                  ))}
                </div>
                <p className="text-sm text-muted-foreground mt-3">
                  Selected: {settings.timing.length === 0 ? 'None' : settings.timing.map(t => 
                    timingOptions.find(o => o.value === t)?.label
                  ).join(', ')}
                </p>
              </CardContent>
            </Card>

            {/* Templates */}
            <Card>
              <CardHeader>
                <CardTitle>Message Templates</CardTitle>
                <CardDescription>
                  Customize reminder messages. Use variables: {'{patient_name}'}, {'{provider_name}'}, {'{date}'}, {'{time}'}, {'{location}'}, {'{practice_name}'}, {'{practice_phone}'}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue="sms">
                  <TabsList>
                    <TabsTrigger value="sms">SMS Template</TabsTrigger>
                    <TabsTrigger value="email">Email Template</TabsTrigger>
                  </TabsList>
                  <TabsContent value="sms" className="space-y-4">
                    <div className="space-y-2">
                      <Label>SMS Message (max 160 chars recommended)</Label>
                      <Textarea
                        value={settings.smsTemplate}
                        onChange={(e) => setSettings(prev => ({ ...prev, smsTemplate: e.target.value }))}
                        rows={4}
                      />
                      <p className="text-xs text-muted-foreground">
                        {settings.smsTemplate.length} characters
                      </p>
                    </div>
                  </TabsContent>
                  <TabsContent value="email" className="space-y-4">
                    <div className="space-y-2">
                      <Label>Email Subject</Label>
                      <Input
                        value={settings.emailSubject}
                        onChange={(e) => setSettings(prev => ({ ...prev, emailSubject: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Email Body</Label>
                      <Textarea
                        value={settings.emailTemplate}
                        onChange={(e) => setSettings(prev => ({ ...prev, emailTemplate: e.target.value }))}
                        rows={12}
                        className="font-mono text-sm"
                      />
                    </div>
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
