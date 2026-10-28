import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { 
  MessageSquare, 
  Mail, 
  Phone, 
  Calendar, 
  Pill,
  Filter,
  Clock
} from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { format } from "date-fns";

interface CommunicationEntry {
  id: string;
  type: "message" | "appointment" | "prescription" | "call";
  /** A message's subject, as stored. Appointments and prescriptions are titled at render. */
  subject?: string;
  /** Stored appointment type (e.g. "follow-up"), mapped to a label at render. */
  appointmentType?: string;
  medicationName?: string;
  /** Stored text; null for an appointment without notes. */
  content: string | null;
  date: Date;
  status?: string;
  direction?: "inbound" | "outbound";
}

interface PatientCommunicationLogProps {
  patientId: string;
  patientName: string;
}

export function PatientCommunicationLog({ patientId, patientName }: PatientCommunicationLogProps) {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const [communications, setCommunications] = useState<CommunicationEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>("all");

  useEffect(() => {
    if (user && patientId) {
      fetchCommunications();
    }
  }, [user, patientId]);

  const fetchCommunications = async () => {
    if (!user || !patientId) return;
    setLoading(true);

    try {
      const [messagesRes, appointmentsRes, prescriptionsRes] = await Promise.all([
        api
          .from("portal_messages")
          .select("*")
          .eq("patient_id", patientId)
          .order("created_at", { ascending: false })
          .limit(50),
        api
          .from("appointments")
          .select("*")
          .eq("patient_id", patientId)
          .order("scheduled_at", { ascending: false })
          .limit(50),
        api
          .from("prescriptions")
          .select("*")
          .eq("patient_id", patientId)
          .order("created_at", { ascending: false })
          .limit(50),
      ]);

      const entries: CommunicationEntry[] = [];

      // Add messages
      (messagesRes.data || []).forEach((msg) => {
        entries.push({
          id: msg.id,
          type: "message",
          subject: msg.subject,
          content: msg.content,
          date: new Date(msg.created_at),
          direction: msg.sender_type === "patient" ? "inbound" : "outbound",
          status: msg.is_read ? "read" : "unread",
        });
      });

      // Add appointments
      (appointmentsRes.data || []).forEach((apt) => {
        entries.push({
          id: apt.id,
          type: "appointment",
          appointmentType: apt.appointment_type,
          content: apt.notes || null,
          date: new Date(apt.scheduled_at),
          status: apt.status,
        });
      });

      // Add prescriptions
      (prescriptionsRes.data || []).forEach((rx) => {
        entries.push({
          id: rx.id,
          type: "prescription",
          medicationName: rx.medication_name,
          content: `${rx.dosage} - ${rx.frequency}`,
          date: new Date(rx.created_at),
          status: rx.status || "active",
        });
      });

      // Sort by date
      entries.sort((a, b) => b.date.getTime() - a.date.getTime());
      setCommunications(entries);
    } catch (error) {
      console.error("Error fetching communications:", error);
    } finally {
      setLoading(false);
    }
  };

  const getIcon = (type: string) => {
    switch (type) {
      case "message":
        return MessageSquare;
      case "appointment":
        return Calendar;
      case "prescription":
        return Pill;
      case "call":
        return Phone;
      default:
        return Mail;
    }
  };

  const getTypeColor = (type: string) => {
    switch (type) {
      case "message":
        return "bg-info/10 text-info";
      case "appointment":
        return "bg-info/10 text-info";
      case "prescription":
        return "bg-success/10 text-success";
      case "call":
        return "bg-warning/10 text-warning";
      default:
        return "bg-muted text-muted-foreground";
    }
  };

  // Stored values are matched against the vocabulary the app writes; anything
  // else is shown as itself rather than looked up.
  const appointmentTitle = (type: string) => {
    switch (type) {
      case "new-patient": return ui("New patient appointment");
      case "follow-up": return ui("Follow-up appointment");
      case "urgent": return ui("Urgent appointment");
      case "telehealth": return ui("Video appointment");
      case "phone": return ui("Phone appointment");
      case "annual-physical": return ui("Annual physical appointment");
      default: return ui("{type} appointment", { type: type.replace(/-/g, " ") });
    }
  };

  const getTitle = (comm: CommunicationEntry) => {
    switch (comm.type) {
      case "appointment": return appointmentTitle(comm.appointmentType ?? "");
      case "prescription": return ui("Rx: {medication}", { medication: comm.medicationName ?? "" });
      default: return comm.subject ?? "";
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case "read": return ui("Read");
      case "unread": return ui("Unread");
      case "scheduled": return ui("Scheduled");
      case "confirmed": return ui("Confirmed");
      case "checked-in": return ui("Checked In");
      case "in-room": return ui("In Room");
      case "with-provider": return ui("With Provider");
      case "checkout": return ui("Checkout");
      case "completed": return ui("Completed");
      case "cancelled": return ui("Cancelled");
      case "no-show": return ui("No Show");
      case "active": return ui("Active");
      case "expired": return ui("Expired");
      case "needs-refill": return ui("Needs refill");
      case "discontinued": return ui("Discontinued");
      default: return status;
    }
  };

  const filteredCommunications = filter === "all" 
    ? communications 
    : communications.filter((c) => c.type === filter);

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MessageSquare className="w-5 h-5" />
            {ui("Communication History")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="animate-pulse space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-16 bg-muted rounded-lg" />
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-5 h-5" />
            {ui("Communication History")}
          </div>
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger className="w-[150px]">
              <Filter className="w-4 h-4 mr-2" />
              <SelectValue placeholder={ui("Filter")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{ui("All")}</SelectItem>
              <SelectItem value="message">{ui("Messages")}</SelectItem>
              <SelectItem value="appointment">{ui("Appointments")}</SelectItem>
              <SelectItem value="prescription">{ui("Prescriptions")}</SelectItem>
            </SelectContent>
          </Select>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {filteredCommunications.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <MessageSquare className="w-8 h-8 mx-auto mb-2 opacity-50" />
            <p>{ui("No communications found for this patient.")}</p>
          </div>
        ) : (
          <ScrollArea className="h-[400px] pr-4">
            <div className="space-y-3">
              {filteredCommunications.map((comm) => {
                const Icon = getIcon(comm.type);
                return (
                  <div
                    key={comm.id}
                    className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg border border-border hover:bg-muted/70 transition-colors"
                  >
                    <div className={`p-2 rounded-lg ${getTypeColor(comm.type)}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="font-medium text-foreground truncate">
                          {getTitle(comm)}
                        </h4>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          {comm.direction && (
                            <Badge variant="outline" className="text-xs">
                              {comm.direction === "inbound" ? ui("Inbound") : ui("Outbound")}
                            </Badge>
                          )}
                          {comm.status && (
                            <Badge variant="secondary" className="text-xs">
                              {getStatusLabel(comm.status)}
                            </Badge>
                          )}
                        </div>
                      </div>
                      <p className="text-sm text-muted-foreground truncate mt-1">
                        {comm.content ?? ui("Scheduled appointment")}
                      </p>
                      <p className="text-xs text-muted-foreground flex items-center gap-1 mt-2">
                        <Clock className="w-3 h-3" />
                        {ui("{date} at {time}", { date: format(comm.date, "MMM d, yyyy"), time: format(comm.date, "h:mm a") })}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        )}
      </CardContent>
    </Card>
  );
}
