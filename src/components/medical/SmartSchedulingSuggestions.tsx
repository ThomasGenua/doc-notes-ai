import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Calendar, Clock, Lightbulb, TrendingUp, AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { format, addDays, addWeeks, addMonths } from "date-fns";

interface SchedulingSuggestion {
  patientName: string;
  patientId: string;
  reason: string;
  suggestedInterval: string;
  suggestedDate: Date;
  priority: "high" | "medium" | "low";
  condition?: string;
}

export function SmartSchedulingSuggestions() {
  const { user } = useAuth();
  const [suggestions, setSuggestions] = useState<SchedulingSuggestion[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (user) {
      generateSuggestions();
    }
  }, [user]);

  const generateSuggestions = async () => {
    if (!user) return;
    setLoading(true);

    try {
      // Fetch patients with their problems and last appointments
      const [patientsRes, appointmentsRes, problemsRes] = await Promise.all([
        supabase.from("patients").select("id, first_name, last_name").eq("physician_id", user.id),
        supabase
          .from("appointments")
          .select("patient_id, patient_name, scheduled_at, appointment_type")
          .eq("physician_id", user.id)
          .order("scheduled_at", { ascending: false }),
        supabase
          .from("patient_problems")
          .select("patient_id, patient_name, problem_name, status")
          .eq("physician_id", user.id)
          .eq("status", "active"),
      ]);

      const patients = patientsRes.data || [];
      const appointments = appointmentsRes.data || [];
      const problems = problemsRes.data || [];

      const newSuggestions: SchedulingSuggestion[] = [];

      // Group appointments by patient
      const lastAppointmentByPatient: Record<string, Date> = {};
      appointments.forEach((apt) => {
        if (apt.patient_id && !lastAppointmentByPatient[apt.patient_id]) {
          lastAppointmentByPatient[apt.patient_id] = new Date(apt.scheduled_at);
        }
      });

      // Check for chronic conditions needing follow-up
      const chronicConditions: Record<string, { interval: number; unit: "days" | "weeks" | "months" }> = {
        diabetes: { interval: 3, unit: "months" },
        hypertension: { interval: 3, unit: "months" },
        "type 2 diabetes": { interval: 3, unit: "months" },
        copd: { interval: 3, unit: "months" },
        asthma: { interval: 6, unit: "months" },
        "heart failure": { interval: 1, unit: "months" },
        "coronary artery disease": { interval: 3, unit: "months" },
        "chronic kidney disease": { interval: 3, unit: "months" },
        hypothyroidism: { interval: 6, unit: "months" },
        hyperlipidemia: { interval: 6, unit: "months" },
      };

      problems.forEach((problem) => {
        const conditionKey = problem.problem_name.toLowerCase();
        const schedule = Object.entries(chronicConditions).find(([key]) =>
          conditionKey.includes(key)
        );

        if (schedule && problem.patient_id) {
          const [conditionName, { interval, unit }] = schedule;
          const lastVisit = lastAppointmentByPatient[problem.patient_id];
          
          let suggestedDate: Date;
          if (unit === "days") {
            suggestedDate = lastVisit ? addDays(lastVisit, interval) : addDays(new Date(), 7);
          } else if (unit === "weeks") {
            suggestedDate = lastVisit ? addWeeks(lastVisit, interval) : addWeeks(new Date(), 2);
          } else {
            suggestedDate = lastVisit ? addMonths(lastVisit, interval) : addMonths(new Date(), 1);
          }

          // Only suggest if the date is in the future or overdue
          const isOverdue = suggestedDate < new Date();
          
          newSuggestions.push({
            patientName: problem.patient_name,
            patientId: problem.patient_id,
            reason: isOverdue ? `Overdue: ${problem.problem_name} follow-up` : `${problem.problem_name} follow-up due`,
            suggestedInterval: `Every ${interval} ${unit}`,
            suggestedDate: isOverdue ? addDays(new Date(), 7) : suggestedDate,
            priority: isOverdue ? "high" : "medium",
            condition: problem.problem_name,
          });
        }
      });

      // Check for patients without recent visits (6+ months)
      const sixMonthsAgo = addMonths(new Date(), -6);
      patients.forEach((patient) => {
        const lastVisit = lastAppointmentByPatient[patient.id];
        const hasRecentVisit = lastVisit && lastVisit > sixMonthsAgo;
        const alreadySuggested = newSuggestions.some((s) => s.patientId === patient.id);

        if (!hasRecentVisit && !alreadySuggested) {
          newSuggestions.push({
            patientName: `${patient.first_name} ${patient.last_name}`,
            patientId: patient.id,
            reason: lastVisit 
              ? `No visit since ${format(lastVisit, "MMM yyyy")}`
              : "New patient - schedule wellness visit",
            suggestedInterval: "Wellness check recommended",
            suggestedDate: addWeeks(new Date(), 2),
            priority: "low",
          });
        }
      });

      // Sort by priority and date
      const priorityOrder = { high: 0, medium: 1, low: 2 };
      newSuggestions.sort((a, b) => {
        if (priorityOrder[a.priority] !== priorityOrder[b.priority]) {
          return priorityOrder[a.priority] - priorityOrder[b.priority];
        }
        return a.suggestedDate.getTime() - b.suggestedDate.getTime();
      });

      setSuggestions(newSuggestions.slice(0, 10));
    } catch (error) {
      console.error("Error generating suggestions:", error);
    } finally {
      setLoading(false);
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case "high":
        return "destructive";
      case "medium":
        return "secondary";
      default:
        return "outline";
    }
  };

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lightbulb className="w-5 h-5 text-amber-500" />
            Smart Scheduling Suggestions
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="animate-pulse space-y-3">
            {[1, 2, 3].map((i) => (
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
            <Lightbulb className="w-5 h-5 text-amber-500" />
            Smart Scheduling Suggestions
          </div>
          <Button variant="outline" size="sm" onClick={generateSuggestions}>
            Refresh
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {suggestions.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <Calendar className="w-8 h-8 mx-auto mb-2 opacity-50" />
            <p>No scheduling suggestions at this time.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {suggestions.map((suggestion, index) => (
              <div
                key={index}
                className="flex items-center justify-between p-3 bg-muted/50 rounded-lg border border-border"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground">
                      {suggestion.patientName}
                    </span>
                    <Badge variant={getPriorityColor(suggestion.priority)}>
                      {suggestion.priority}
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground flex items-center gap-2">
                    {suggestion.priority === "high" && (
                      <AlertTriangle className="w-3 h-3 text-destructive" />
                    )}
                    {suggestion.reason}
                  </p>
                  <div className="flex items-center gap-4 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <TrendingUp className="w-3 h-3" />
                      {suggestion.suggestedInterval}
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      Suggest: {format(suggestion.suggestedDate, "MMM d, yyyy")}
                    </span>
                  </div>
                </div>
                <Button variant="outline" size="sm">
                  Schedule
                </Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
