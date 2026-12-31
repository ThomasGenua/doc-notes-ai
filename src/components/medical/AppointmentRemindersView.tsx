import { useState, useEffect, useCallback } from "react";
import { Bell, Send, RefreshCw, Clock, CheckCircle, XCircle, Mail, Phone, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { format, addDays, isAfter } from "date-fns";

interface Reminder {
  id: string;
  appointment_id: string;
  patient_name: string;
  patient_email: string | null;
  patient_phone: string | null;
  channel: string;
  status: string;
  scheduled_for: string;
  sent_at: string | null;
  error_message: string | null;
  created_at: string;
}

export function AppointmentRemindersView() {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [filterStatus, setFilterStatus] = useState<string>("all");

  const fetchReminders = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const { data } = await api
      .from("appointment_reminders")
      .select("*")
      .eq("physician_id", user.id)
      .order("scheduled_for", { ascending: true });
    setReminders((data as Reminder[]) || []);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void fetchReminders();
  }, [fetchReminders]);

  const generateReminders = async () => {
    if (!user) return;
    setGenerating(true);
    try {
      // Get upcoming appointments in the next 7 days
      const now = new Date().toISOString();
      const weekFromNow = addDays(new Date(), 7).toISOString();
      
      const { data: appointments } = await api
        .from("appointments")
        .select("id, patient_name, patient_id, scheduled_at")
        .eq("physician_id", user.id)
        .eq("status", "scheduled")
        .gte("scheduled_at", now)
        .lte("scheduled_at", weekFromNow);

      if (!appointments || appointments.length === 0) {
        toast({ title: ui("No upcoming appointments"), description: ui("No appointments found in the next 7 days.") });
        setGenerating(false);
        return;
      }

      // Check which already have reminders
      const existingIds = new Set(reminders.map(r => r.appointment_id));
      const newAppts = appointments.filter(a => !existingIds.has(a.id));

      if (newAppts.length === 0) {
        toast({ title: ui("All set"), description: ui("Reminders already exist for all upcoming appointments.") });
        setGenerating(false);
        return;
      }

      // Get patient emails
      const patientIds = [...new Set(newAppts.filter(a => a.patient_id).map(a => a.patient_id))];
      const { data: patients } = await api
        .from("patients")
        .select("id, email, phone")
        .in("id", patientIds);

      const patientMap = new Map(patients?.map(p => [p.id, p]) || []);

      const remindersToInsert = newAppts.map(a => {
        const patient = a.patient_id ? patientMap.get(a.patient_id) : null;
        return {
          appointment_id: a.id,
          physician_id: user.id,
          patient_id: a.patient_id,
          patient_name: a.patient_name,
          patient_email: patient?.email || null,
          patient_phone: patient?.phone || null,
          channel: "email",
          status: "pending",
          scheduled_for: addDays(new Date(a.scheduled_at), -1).toISOString(),
        };
      });

      // Reported a count of reminders created without checking that any were.
      // A clinic that believes reminders are going out and stops phoning is
      // worse off than one that knows they are not.
      const { error } = await api.from("appointment_reminders").insert(remindersToInsert);
      if (error) {
        toast({ title: ui("Could not generate reminders"), description: error.message, variant: "destructive" });
        setGenerating(false);
        return;
      }
      toast({ title: ui("Reminders generated"), description: ui('{count} reminders created.', { count: remindersToInsert.length }) });
      fetchReminders();
    } catch (e) {
      toast({ title: ui("Error"), description: ui("Failed to generate reminders."), variant: "destructive" });
    }
    setGenerating(false);
  };

  const sendReminder = async (reminderId: string) => {
    setSending(reminderId);
    try {
      const { data, error } = await api.functions.invoke("send-reminder", {
        body: { reminderId },
      });
      if (error) throw error;

      // The function returns 200 with success:false when it could not deliver
      // (no provider configured, no address on file, provider rejected it).
      // Reporting "sent" on that response is how a practice ends up trusting a
      // reminder log that describes nothing that happened.
      if (data?.success) {
        toast({ title: ui("Provider accepted the email. Delivery is unconfirmed.") });
      } else {
        toast({
          title: ui('No confirmation'),
          description: ui(
            'Check email eligibility, timing and prior attempts before contacting the patient.',
          ),
          variant: 'destructive',
        });
      }
      fetchReminders();
    } catch {
      toast({ title: ui("Failed"), description: ui("Could not send reminder."), variant: "destructive" });
    }
    setSending(null);
  };

  const filtered = filterStatus === "all" ? reminders : reminders.filter(r => r.status === filterStatus);

  const statusIcon = (status: string) => {
    switch (status) {
      case "sent": return <CheckCircle className="w-4 h-4 text-success" />;
      case "failed": return <XCircle className="w-4 h-4 text-destructive" />;
      case "cancelled": return <XCircle className="w-4 h-4 text-muted-foreground" />;
      default: return <Clock className="w-4 h-4 text-warning" />;
    }
  };

  const statusBadge = (status: string) => {
    const variants: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
      pending: "outline", sent: "default", failed: "destructive", cancelled: "secondary",
    };
    const label = status === 'pending' ? ui('Pending')
      : status === 'sent' ? ui('Sent')
      : status === 'failed' ? ui('Failed')
      : status === 'cancelled' ? ui('Cancelled')
      : status;
    return <Badge variant={variants[status] || "outline"}>{label}</Badge>;
  };

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <div className="flex flex-col gap-3 p-4 md:p-6 border-b border-border sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <Bell className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-foreground">{ui("Appointment Reminders")}</h1>
            <p className="text-sm text-muted-foreground">{ui('{count} reminders total', { count: reminders.length })}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={filterStatus} onValueChange={setFilterStatus}>
            <SelectTrigger className="w-[130px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{ui("All")}</SelectItem>
              <SelectItem value="pending">{ui("Pending")}</SelectItem>
              <SelectItem value="sent">{ui("Sent")}</SelectItem>
              <SelectItem value="failed">{ui("Failed")}</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={fetchReminders}>
            <RefreshCw className="w-4 h-4 mr-2" />
            {ui("Refresh")}
          </Button>
          <Button variant="medical" onClick={generateReminders} disabled={generating}>
            {generating ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Bell className="w-4 h-4 mr-2" />}
            {ui("Generate Reminders")}
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            <Bell className="w-12 h-12 mx-auto mb-4 opacity-50" />
            <p>{ui('No reminders found. Click "Generate Reminders" to create reminders for upcoming appointments.')}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((reminder) => (
              <Card key={reminder.id}>
                <CardContent className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3 min-w-0 sm:items-center sm:gap-4">
                    {statusIcon(reminder.status)}
                    <div>
                      <p className="font-medium text-foreground">{reminder.patient_name}</p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                        <span>{ui('Scheduled: {time}', { time: format(new Date(reminder.scheduled_for), "MMM d, yyyy h:mm a") })}</span>
                        {reminder.channel === "email" && <Mail className="w-3 h-3" />}
                        {reminder.channel === "sms" && <Phone className="w-3 h-3" />}
                        <span className="break-all">{reminder.patient_email || reminder.patient_phone || ui("No contact")}</span>
                      </div>
                      {reminder.error_message && (
                        <p className="text-xs text-destructive mt-1">{reminder.error_message === 'mail_acceptance_unknown'
                          ? ui('Check email eligibility, timing and prior attempts before contacting the patient.')
                          : reminder.error_message}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {reminder.error_message === 'mail_acceptance_unknown'
                      ? <Badge variant="destructive">{ui('No confirmation')}</Badge>
                      : statusBadge(reminder.status)}
                    {reminder.channel === 'email' && reminder.error_message !== 'mail_acceptance_unknown' && (reminder.status === "pending" || reminder.status === "failed") && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => sendReminder(reminder.id)}
                        disabled={sending === reminder.id}
                      >
                        {sending === reminder.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <>
                            <Send className="w-4 h-4 mr-1" />
                            {ui("Send")}
                          </>
                        )}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
