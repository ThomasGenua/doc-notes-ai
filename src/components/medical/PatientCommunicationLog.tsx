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
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { format } from "date-fns";

interface CommunicationEntry {
  id: string;
  type: "message" | "appointment" | "prescription" | "call";
  title: string;
  content: string;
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
        supabase
          .from("portal_messages")
          .select("*")
          .eq("patient_id", patientId)
          .order("created_at", { ascending: false })
          .limit(50),
        supabase
          .from("appointments")
          .select("*")
          .eq("patient_id", patientId)
          .order("scheduled_at", { ascending: false })
          .limit(50),
        supabase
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
          title: msg.subject,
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
          title: `${apt.appointment_type.replace(/-/g, " ")} appointment`,
          content: apt.notes || "Scheduled appointment",
          date: new Date(apt.scheduled_at),
          status: apt.status,
        });
      });

      // Add prescriptions
      (prescriptionsRes.data || []).forEach((rx) => {
        entries.push({
          id: rx.id,
          type: "prescription",
          title: `Rx: ${rx.medication_name}`,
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
        return "bg-blue-500/10 text-blue-500";
      case "appointment":
        return "bg-purple-500/10 text-purple-500";
      case "prescription":
        return "bg-green-500/10 text-green-500";
      case "call":
        return "bg-amber-500/10 text-amber-500";
      default:
        return "bg-muted text-muted-foreground";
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
            Communication History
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
            Communication History
          </div>
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger className="w-[150px]">
              <Filter className="w-4 h-4 mr-2" />
              <SelectValue placeholder="Filter" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="message">Messages</SelectItem>
              <SelectItem value="appointment">Appointments</SelectItem>
              <SelectItem value="prescription">Prescriptions</SelectItem>
            </SelectContent>
          </Select>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {filteredCommunications.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <MessageSquare className="w-8 h-8 mx-auto mb-2 opacity-50" />
            <p>No communications found for this patient.</p>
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
                          {comm.title}
                        </h4>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          {comm.direction && (
                            <Badge variant="outline" className="text-xs">
                              {comm.direction}
                            </Badge>
                          )}
                          {comm.status && (
                            <Badge variant="secondary" className="text-xs capitalize">
                              {comm.status}
                            </Badge>
                          )}
                        </div>
                      </div>
                      <p className="text-sm text-muted-foreground truncate mt-1">
                        {comm.content}
                      </p>
                      <p className="text-xs text-muted-foreground flex items-center gap-1 mt-2">
                        <Clock className="w-3 h-3" />
                        {format(comm.date, "MMM d, yyyy 'at' h:mm a")}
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
