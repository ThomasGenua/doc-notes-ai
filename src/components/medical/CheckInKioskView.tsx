import { useState, useEffect, useRef, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Monitor, Search, CheckCircle, RotateCcw, Maximize, Minimize, UserCheck } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { toast } from "sonner";
import { format } from "date-fns";

interface TodayAppointment {
  id: string;
  patient_name: string;
  patient_id: string | null;
  scheduled_at: string;
  appointment_type: string;
  check_in_status: string | null;
  duration_minutes: number;
}

const INACTIVITY_TIMEOUT = 30000; // 30 seconds

export function CheckInKioskView() {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState("");
  const [appointments, setAppointments] = useState<TodayAppointment[]>([]);
  const [filteredAppointments, setFilteredAppointments] = useState<TodayAppointment[]>([]);
  const [checkedIn, setCheckedIn] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const inactivityTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetKiosk = useCallback(() => {
    setSearchQuery("");
    setFilteredAppointments([]);
    setCheckedIn(null);
  }, []);

  const resetInactivityTimer = useCallback(() => {
    if (inactivityTimer.current) clearTimeout(inactivityTimer.current);
    inactivityTimer.current = setTimeout(resetKiosk, INACTIVITY_TIMEOUT);
  }, [resetKiosk]);

  useEffect(() => {
    const events = ["mousedown", "keydown", "touchstart", "mousemove"];
    events.forEach(e => document.addEventListener(e, resetInactivityTimer));
    return () => {
      events.forEach(e => document.removeEventListener(e, resetInactivityTimer));
      if (inactivityTimer.current) clearTimeout(inactivityTimer.current);
    };
  }, [resetInactivityTimer]);

  useEffect(() => {
    if (!user) return;
    const fetchToday = async () => {
      const today = new Date();
      const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate()).toISOString();
      const endOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).toISOString();
      
      const { data } = await api
        .from("appointments")
        .select("id, patient_name, patient_id, scheduled_at, appointment_type, check_in_status, duration_minutes")
        .eq("physician_id", user.id)
        .gte("scheduled_at", startOfDay)
        .lt("scheduled_at", endOfDay)
        .in("status", ["scheduled", "confirmed"])
        .order("scheduled_at");
      
      if (data) setAppointments(data);
    };
    fetchToday();
    const interval = setInterval(fetchToday, 60000);
    return () => clearInterval(interval);
  }, [user]);

  useEffect(() => {
    if (searchQuery.length < 2) {
      setFilteredAppointments([]);
      return;
    }
    const q = searchQuery.toLowerCase();
    setFilteredAppointments(
      appointments.filter(a => a.patient_name.toLowerCase().includes(q))
    );
  }, [searchQuery, appointments]);

  const handleCheckIn = async (appointmentId: string) => {
    const { error } = await api
      .from("appointments")
      .update({ check_in_status: "checked-in" })
      .eq("id", appointmentId);
    
    if (error) {
      toast.error(ui("Check-in failed"));
    } else {
      setCheckedIn(appointmentId);
      setAppointments(prev => prev.map(a => a.id === appointmentId ? { ...a, check_in_status: "checked-in" } : a));
      toast.success(ui("Checked in successfully!"));
      setTimeout(resetKiosk, 5000);
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen();
      setIsFullscreen(true);
    } else {
      document.exitFullscreen();
      setIsFullscreen(false);
    }
  };

  if (checkedIn) {
    const apt = appointments.find(a => a.id === checkedIn);
    return (
      <div className="flex-1 flex items-center justify-center bg-background p-8">
        <Card className="w-full max-w-lg text-center p-8">
          <CheckCircle className="w-24 h-24 text-primary mx-auto mb-6" />
          <h2 className="text-3xl font-bold text-foreground mb-2">{ui("You're Checked In!")}</h2>
          <p className="text-xl text-muted-foreground mb-2">{apt?.patient_name}</p>
          <p className="text-lg text-muted-foreground">
            {ui('Appointment at {time}', { time: apt ? format(new Date(apt.scheduled_at), "h:mm a") : "" })}
          </p>
          <p className="text-muted-foreground mt-6">{ui("Please have a seat. We'll call you shortly.")}</p>
        </Card>
      </div>
    );
  }

  return (
    <ScrollArea className="flex-1">
      <div className="p-4 md:p-8 space-y-8">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
              <Monitor className="w-6 h-6 text-primary" />
            </div>
            <div>
              <h1 className="text-3xl font-bold text-foreground">{ui("Patient Check-In")}</h1>
              <p className="text-muted-foreground">{ui("Search your name to check in")}</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="icon" onClick={resetKiosk}>
              <RotateCcw className="w-5 h-5" />
            </Button>
            <Button variant="outline" size="icon" onClick={toggleFullscreen}>
              {isFullscreen ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
            </Button>
          </div>
        </div>

        {/* Search */}
        <Card>
          <CardContent className="p-6">
            <div className="relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-6 h-6 text-muted-foreground" />
              <Input
                placeholder={ui("Enter your name to find your appointment...")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-14 h-16 text-xl"
                autoFocus
              />
            </div>
          </CardContent>
        </Card>

        {/* Results */}
        {filteredAppointments.length > 0 && (
          <div className="space-y-4">
            <h2 className="text-xl font-semibold text-foreground">{ui("Today's Appointments")}</h2>
            {filteredAppointments.map(apt => (
              <Card key={apt.id} className="hover:shadow-md transition-shadow">
                <CardContent className="p-6 flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <UserCheck className="w-10 h-10 text-primary" />
                    <div>
                      <p className="text-xl font-semibold text-foreground">{apt.patient_name}</p>
                      <p className="text-lg text-muted-foreground">
                        {format(new Date(apt.scheduled_at), "h:mm a")} — {apt.appointment_type.replace(/-/g, " ")}
                      </p>
                    </div>
                  </div>
                  {apt.check_in_status === "checked-in" ? (
                    <Badge className="text-lg px-4 py-2 bg-primary/10 text-primary border-primary/20">
                      <CheckCircle className="w-5 h-5 mr-2" /> {ui("Checked In")}
                    </Badge>
                  ) : (
                    <Button size="lg" className="text-lg px-8 py-6 h-auto" onClick={() => handleCheckIn(apt.id)}>
                      {ui("Check In")}
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {searchQuery.length >= 2 && filteredAppointments.length === 0 && (
          <Card>
            <CardContent className="p-8 text-center">
              <p className="text-xl text-muted-foreground">{ui("No appointments found. Please check with the front desk.")}</p>
            </CardContent>
          </Card>
        )}
      </div>
    </ScrollArea>
  );
}
