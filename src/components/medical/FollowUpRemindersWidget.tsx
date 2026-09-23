import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CalendarClock, AlertTriangle, User } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { format, isToday, isPast, addDays, isBefore } from "date-fns";
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface FollowUp {
  id: string;
  patientName: string;
  followUpDate: Date;
  chiefComplaint: string;
}

interface FollowUpRemindersWidgetProps {
  onNavigate: (view: string) => void;
}

export function FollowUpRemindersWidget({ onNavigate }: FollowUpRemindersWidgetProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);

  useEffect(() => {
    if (user) fetchFollowUps();
  }, [user]);

  const fetchFollowUps = async () => {
    if (!user) return;

    const sevenDaysFromNow = addDays(new Date(), 7);
    const { data } = await supabase
      .from('patient_notes')
      .select('id, patient_name, follow_up_date, chief_complaint')
      .eq('physician_id', user.id)
      .not('follow_up_date', 'is', null)
      .lte('follow_up_date', sevenDaysFromNow.toISOString())
      .order('follow_up_date', { ascending: true })
      .limit(5);

    if (data) {
      setFollowUps(data.map(n => ({
        id: n.id,
        patientName: n.patient_name,
        followUpDate: new Date(n.follow_up_date),
        chiefComplaint: n.chief_complaint || '',
      })));
    }
  };

  const getStatusColor = (date: Date) => {
    if (isPast(date) && !isToday(date)) {
      return 'bg-destructive/10 border-destructive/20 text-destructive';
    }
    if (isToday(date)) {
      return 'bg-warning dark:bg-warning/10 border-warning dark:border-warning';
    }
    return 'bg-muted/50 border-border';
  };

  const getStatusBadge = (date: Date) => {
    if (isPast(date) && !isToday(date)) {
      return <Badge variant="destructive" className="text-xs">{ui("Overdue")}</Badge>;
    }
    if (isToday(date)) {
      return <Badge className="bg-warning text-primary-foreground text-xs">{ui("Today")}</Badge>;
    }
    return <Badge variant="secondary" className="text-xs">{format(date, 'MMM d')}</Badge>;
  };

  if (followUps.length === 0) {
    return null;
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-lg flex items-center gap-2">
          <CalendarClock className="w-5 h-5 text-primary" />
          {ui("Follow-up Reminders")}
        </CardTitle>
        <Badge variant="secondary">{followUps.length}</Badge>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          {followUps.map((followUp) => (
            <div
              key={followUp.id}
              className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer hover:shadow-sm transition-all ${getStatusColor(followUp.followUpDate)}`}
              onClick={() => onNavigate('notes')}
            >
              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                {isPast(followUp.followUpDate) && !isToday(followUp.followUpDate) ? (
                  <AlertTriangle className="w-4 h-4 text-destructive" />
                ) : (
                  <User className="w-4 h-4 text-primary" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground truncate">
                  {followUp.patientName}
                </p>
                <p className="text-xs text-muted-foreground truncate">
                  {followUp.chiefComplaint}
                </p>
              </div>
              {getStatusBadge(followUp.followUpDate)}
            </div>
          ))}
        </div>
        <Button 
          variant="ghost" 
          size="sm" 
          className="w-full mt-2" 
          onClick={() => onNavigate('notes')}
        >
          {ui("View all notes")}
        </Button>
      </CardContent>
    </Card>
  );
}
