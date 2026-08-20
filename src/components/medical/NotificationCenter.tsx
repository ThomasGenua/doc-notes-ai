import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { 
  Bell, 
  AlertTriangle, 
  FlaskConical, 
  Pill, 
  Mail, 
  CheckSquare,
  X,
  Check,
  Clock
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";

interface Notification {
  id: string;
  type: 'alert' | 'lab' | 'refill' | 'message' | 'task';
  title: string;
  description: string;
  severity: 'info' | 'warning' | 'critical';
  isRead: boolean;
  createdAt: Date;
  patientName?: string;
  sourceTable: string;
  sourceId: string;
}

export function NotificationCenter() {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('all');

  useEffect(() => {
    if (user) {
      fetchNotifications();
      setupRealtimeSubscriptions();
    }
  }, [user]);

  const fetchNotifications = async () => {
    if (!user) return;
    setLoading(true);

    try {
      const allNotifications: Notification[] = [];

      // Fetch clinical alerts
      const { data: alerts } = await supabase
        .from('clinical_alerts')
        .select('*')
        .eq('physician_id', user.id)
        .eq('is_dismissed', false)
        .order('created_at', { ascending: false })
        .limit(20);

      if (alerts) {
        allNotifications.push(...alerts.map(a => ({
          id: a.id,
          type: 'alert' as const,
          title: a.title,
          description: a.description || '',
          severity: a.severity as 'info' | 'warning' | 'critical',
          isRead: false,
          createdAt: new Date(a.created_at),
          patientName: a.patient_name || undefined,
          sourceTable: 'clinical_alerts',
          sourceId: a.id,
        })));
      }

      // Fetch unread portal messages
      const { data: messages } = await supabase
        .from('portal_messages')
        .select('*, patients!inner(first_name, last_name)')
        .eq('physician_id', user.id)
        .eq('sender_type', 'patient')
        .eq('is_read', false)
        .order('created_at', { ascending: false })
        .limit(20);

      if (messages) {
        allNotifications.push(...messages.map((m: any) => ({
          id: m.id,
          type: 'message' as const,
          title: `Message: ${m.subject}`,
          description: m.content.substring(0, 100) + '...',
          severity: 'info' as const,
          isRead: m.is_read,
          createdAt: new Date(m.created_at),
          patientName: `${m.patients.first_name} ${m.patients.last_name}`,
          sourceTable: 'portal_messages',
          sourceId: m.id,
        })));
      }

      // Fetch overdue tasks
      const { data: tasks } = await supabase
        .from('tasks')
        .select('*')
        .eq('physician_id', user.id)
        .eq('status', 'pending')
        .lt('due_date', new Date().toISOString())
        .order('due_date', { ascending: false })
        .limit(10);

      if (tasks) {
        allNotifications.push(...tasks.map(t => ({
          id: t.id,
          type: 'task' as const,
          title: `Overdue: ${t.title}`,
          description: t.description || 'Task is past due date',
          severity: t.priority === 'urgent' ? 'critical' as const : 'warning' as const,
          isRead: false,
          createdAt: new Date(t.created_at),
          patientName: t.patient_name || undefined,
          sourceTable: 'tasks',
          sourceId: t.id,
        })));
      }

      // Fetch abnormal lab results (recent)
      const { data: labs } = await supabase
        .from('lab_results')
        .select('*')
        .eq('physician_id', user.id)
        .eq('is_abnormal', true)
        .gte('test_date', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
        .order('test_date', { ascending: false })
        .limit(10);

      if (labs) {
        allNotifications.push(...labs.map(l => ({
          id: l.id,
          type: 'lab' as const,
          title: `Abnormal Lab: ${l.test_name}`,
          description: `Value: ${l.value} ${l.unit || ''} (Ref: ${l.reference_range || 'N/A'})`,
          severity: 'warning' as const,
          isRead: false,
          createdAt: new Date(l.test_date),
          patientName: l.patient_name,
          sourceTable: 'lab_results',
          sourceId: l.id,
        })));
      }

      // Sort by date
      allNotifications.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      setNotifications(allNotifications);
    } catch (error) {
      console.error('Error fetching notifications:', error);
    } finally {
      setLoading(false);
    }
  };

  const setupRealtimeSubscriptions = () => {
    // Subscribe to clinical alerts
    const alertsChannel = supabase
      .channel('notifications-alerts')
      .on('postgres_changes', 
        { event: 'INSERT', schema: 'public', table: 'clinical_alerts' },
        (payload) => {
          if (payload.new.physician_id === user?.id) {
            toast.warning(`New Alert: ${payload.new.title}`);
            fetchNotifications();
          }
        }
      )
      .subscribe();

    // Subscribe to tasks
    const tasksChannel = supabase
      .channel('notifications-tasks')
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'tasks' },
        (payload) => {
          if (payload.new.physician_id === user?.id) {
            toast.info(`New Task: ${payload.new.title}`);
            fetchNotifications();
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(alertsChannel);
      supabase.removeChannel(tasksChannel);
    };
  };

  const dismissNotification = async (notification: Notification) => {
    // Dismissal removes the row from the list immediately. Unchecked, a
    // clinical alert the clinician believes they have cleared reappears on the
    // next load — or worse, they stop looking for it while it is still open.
    let error = null;
    if (notification.sourceTable === 'clinical_alerts') {
      ({ error } = await supabase
        .from('clinical_alerts')
        .update({ is_dismissed: true, dismissed_at: new Date().toISOString() })
        .eq('id', notification.sourceId));
    } else if (notification.sourceTable === 'portal_messages') {
      ({ error } = await supabase
        .from('portal_messages')
        .update({ is_read: true, read_at: new Date().toISOString() })
        .eq('id', notification.sourceId));
    }

    if (error) {
      toast.error(`Could not dismiss this notification: ${error.message}`);
      return;
    }

    setNotifications(prev => prev.filter(n => n.id !== notification.id));
    toast.success('Notification dismissed');
  };

  const dismissAll = async () => {
    for (const notification of notifications) {
      await dismissNotification(notification);
    }
    toast.success('All notifications dismissed');
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'alert': return AlertTriangle;
      case 'lab': return FlaskConical;
      case 'refill': return Pill;
      case 'message': return Mail;
      case 'task': return CheckSquare;
      default: return Bell;
    }
  };

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'critical': return 'text-destructive bg-destructive/10';
      case 'warning': return 'text-warning bg-warning/10';
      default: return 'text-info bg-info/10';
    }
  };

  const filteredNotifications = activeTab === 'all' 
    ? notifications 
    : notifications.filter(n => n.type === activeTab);

  const stats = {
    total: notifications.length,
    alerts: notifications.filter(n => n.type === 'alert').length,
    labs: notifications.filter(n => n.type === 'lab').length,
    messages: notifications.filter(n => n.type === 'message').length,
    tasks: notifications.filter(n => n.type === 'task').length,
    critical: notifications.filter(n => n.severity === 'critical').length,
  };

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Bell className="w-6 h-6 text-primary" />
            Notification Center
          </h1>
          <p className="text-muted-foreground mt-1">
            Real-time alerts, messages, and task reminders
          </p>
        </div>
        {notifications.length > 0 && (
          <Button variant="outline" onClick={dismissAll}>
            <Check className="w-4 h-4 mr-2" />
            Dismiss All
          </Button>
        )}
      </div>

      {/* Stats */}
      <div className="grid grid-cols-5 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <Bell className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.total}</p>
                <p className="text-sm text-muted-foreground">Total</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-destructive/10 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5 text-destructive" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.critical}</p>
                <p className="text-sm text-muted-foreground">Critical</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-warning/10 flex items-center justify-center">
                <FlaskConical className="w-5 h-5 text-warning" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.labs}</p>
                <p className="text-sm text-muted-foreground">Abnormal Labs</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-info/10 flex items-center justify-center">
                <Mail className="w-5 h-5 text-info" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.messages}</p>
                <p className="text-sm text-muted-foreground">Messages</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-info/10 flex items-center justify-center">
                <CheckSquare className="w-5 h-5 text-info" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.tasks}</p>
                <p className="text-sm text-muted-foreground">Overdue Tasks</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Notifications List */}
      <Card>
        <CardHeader>
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList>
              <TabsTrigger value="all">All ({stats.total})</TabsTrigger>
              <TabsTrigger value="alert">Alerts ({stats.alerts})</TabsTrigger>
              <TabsTrigger value="lab">Labs ({stats.labs})</TabsTrigger>
              <TabsTrigger value="message">Messages ({stats.messages})</TabsTrigger>
              <TabsTrigger value="task">Tasks ({stats.tasks})</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-muted-foreground text-center py-8">Loading notifications...</p>
          ) : filteredNotifications.length === 0 ? (
            <div className="text-center py-12">
              <Bell className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
              <p className="text-muted-foreground">No notifications</p>
            </div>
          ) : (
            <ScrollArea className="h-[500px]">
              <div className="space-y-3">
                {filteredNotifications.map(notification => {
                  const Icon = getTypeIcon(notification.type);
                  return (
                    <div
                      key={notification.id}
                      className="flex items-start gap-4 p-4 border border-border rounded-lg hover:bg-accent/50 transition-colors"
                    >
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${getSeverityColor(notification.severity)}`}>
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-medium">{notification.title}</p>
                            {notification.patientName && (
                              <p className="text-sm text-primary">{notification.patientName}</p>
                            )}
                            <p className="text-sm text-muted-foreground mt-1">
                              {notification.description}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            <Badge 
                              variant={notification.severity === 'critical' ? 'destructive' : 'secondary'}
                            >
                              {notification.severity}
                            </Badge>
                            <Button 
                              variant="ghost" 
                              size="icon"
                              onClick={() => dismissNotification(notification)}
                            >
                              <X className="w-4 h-4" />
                            </Button>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 mt-2 text-xs text-muted-foreground">
                          <Clock className="w-3 h-3" />
                          {formatDistanceToNow(notification.createdAt, { addSuffix: true })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
