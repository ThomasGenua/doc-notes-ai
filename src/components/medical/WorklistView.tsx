import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TableSkeleton } from "@/components/TableSkeleton";
import { 
  Inbox, 
  FileText, 
  FlaskConical, 
  Mail, 
  CheckSquare,
  Clock,
  AlertCircle,
  CheckCircle,
  ArrowRight
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { format, isToday, isPast, isTomorrow } from "date-fns";

interface WorklistItem {
  id: string;
  type: 'unsigned-note' | 'pending-lab' | 'message' | 'task';
  title: string;
  patientName?: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  dueDate?: Date;
  createdAt: Date;
  metadata?: Record<string, any>;
}

interface WorklistViewProps {
  onNavigate: (view: string, id?: string) => void;
}

export function WorklistView({ onNavigate }: WorklistViewProps) {
  const { user } = useAuth();
  const [items, setItems] = useState<WorklistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("all");

  useEffect(() => {
    if (user) {
      fetchWorklistItems();
    }
  }, [user]);

  const fetchWorklistItems = async () => {
    if (!user) return;
    setLoading(true);

    try {
      // Fetch unsigned notes (notes from today without treatment plan)
      const { data: notes } = await supabase
        .from('patient_notes')
        .select('*')
        .eq('physician_id', user.id)
        .is('treatment_plan', null)
        .order('created_at', { ascending: false })
        .limit(20);

      // Fetch pending lab results (abnormal labs without physician notes)
      const { data: labs } = await supabase
        .from('lab_results')
        .select('*')
        .eq('physician_id', user.id)
        .eq('is_abnormal', true)
        .is('physician_notes', null)
        .order('created_at', { ascending: false })
        .limit(20);

      // Fetch unread messages
      const { data: messages } = await supabase
        .from('portal_messages')
        .select('*')
        .eq('physician_id', user.id)
        .eq('is_read', false)
        .eq('sender_type', 'patient')
        .order('created_at', { ascending: false })
        .limit(20);

      // Fetch pending tasks
      const { data: tasks } = await supabase
        .from('tasks')
        .select('*')
        .eq('physician_id', user.id)
        .in('status', ['pending', 'in-progress'])
        .order('due_date', { ascending: true })
        .limit(20);

      const worklistItems: WorklistItem[] = [];

      // Transform notes
      notes?.forEach(note => {
        worklistItems.push({
          id: note.id,
          type: 'unsigned-note',
          title: `Unsigned note - ${note.chief_complaint || 'No complaint'}`,
          patientName: note.patient_name,
          priority: 'medium',
          createdAt: new Date(note.created_at),
          metadata: { noteId: note.id }
        });
      });

      // Transform labs
      labs?.forEach(lab => {
        worklistItems.push({
          id: lab.id,
          type: 'pending-lab',
          title: `Review abnormal result - ${lab.test_name}`,
          patientName: lab.patient_name,
          priority: 'high',
          createdAt: new Date(lab.created_at),
          metadata: { labId: lab.id, value: lab.value, unit: lab.unit }
        });
      });

      // Transform messages
      messages?.forEach(msg => {
        worklistItems.push({
          id: msg.id,
          type: 'message',
          title: msg.subject,
          patientName: undefined, // Will need patient lookup
          priority: 'medium',
          createdAt: new Date(msg.created_at),
          metadata: { messageId: msg.id }
        });
      });

      // Transform tasks
      tasks?.forEach(task => {
        const dueDate = task.due_date ? new Date(task.due_date) : undefined;
        let priority: 'low' | 'medium' | 'high' | 'urgent' = task.priority as any;
        if (dueDate && isPast(dueDate) && !isToday(dueDate)) {
          priority = 'urgent';
        }
        worklistItems.push({
          id: task.id,
          type: 'task',
          title: task.title,
          patientName: task.patient_name || undefined,
          priority,
          dueDate,
          createdAt: new Date(task.created_at),
          metadata: { taskId: task.id, taskType: task.task_type }
        });
      });

      // Sort by priority and date
      worklistItems.sort((a, b) => {
        const priorityOrder = { urgent: 0, high: 1, medium: 2, low: 3 };
        if (priorityOrder[a.priority] !== priorityOrder[b.priority]) {
          return priorityOrder[a.priority] - priorityOrder[b.priority];
        }
        return b.createdAt.getTime() - a.createdAt.getTime();
      });

      setItems(worklistItems);
    } catch (error) {
      console.error('Error fetching worklist:', error);
    } finally {
      setLoading(false);
    }
  };

  const getItemIcon = (type: WorklistItem['type']) => {
    switch (type) {
      case 'unsigned-note': return FileText;
      case 'pending-lab': return FlaskConical;
      case 'message': return Mail;
      case 'task': return CheckSquare;
      // Same reasoning as ClinicalAlertsWidget: the value comes from data, and
      // returning undefined here renders <undefined /> and takes the screen
      // down through the ErrorBoundary rather than showing one odd-looking row.
      default: return FileText;
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'urgent': return 'bg-destructive text-destructive-foreground';
      case 'high': return 'bg-warning text-primary-foreground';
      case 'medium': return 'bg-warning text-primary-foreground';
      case 'low': return 'bg-muted text-muted-foreground';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const getTypeLabel = (type: WorklistItem['type']) => {
    switch (type) {
      case 'unsigned-note': return 'Note';
      case 'pending-lab': return 'Lab';
      case 'message': return 'Message';
      case 'task': return 'Task';
    }
  };

  const handleItemClick = (item: WorklistItem) => {
    switch (item.type) {
      case 'unsigned-note':
        onNavigate('note-detail', item.id);
        break;
      case 'pending-lab':
        onNavigate('labs');
        break;
      case 'message':
        onNavigate('portal-messages');
        break;
      case 'task':
        onNavigate('task-form', item.id);
        break;
    }
  };

  const filteredItems = items.filter(item => {
    if (activeTab === 'all') return true;
    if (activeTab === 'notes') return item.type === 'unsigned-note';
    if (activeTab === 'labs') return item.type === 'pending-lab';
    if (activeTab === 'messages') return item.type === 'message';
    if (activeTab === 'tasks') return item.type === 'task';
    return true;
  });

  const counts = {
    all: items.length,
    notes: items.filter(i => i.type === 'unsigned-note').length,
    labs: items.filter(i => i.type === 'pending-lab').length,
    messages: items.filter(i => i.type === 'message').length,
    tasks: items.filter(i => i.type === 'task').length,
  };

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Inbox className="w-6 h-6 text-primary" />
            Smart Inbox
          </h1>
          <p className="text-muted-foreground mt-1">
            All your pending items in one place
          </p>
        </div>
        <Button variant="outline" onClick={fetchWorklistItems}>
          Refresh
        </Button>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="all" className="gap-2">
            All
            {counts.all > 0 && <Badge variant="secondary">{counts.all}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="notes" className="gap-2">
            <FileText className="w-4 h-4" />
            Notes
            {counts.notes > 0 && <Badge variant="secondary">{counts.notes}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="labs" className="gap-2">
            <FlaskConical className="w-4 h-4" />
            Labs
            {counts.labs > 0 && <Badge variant="secondary">{counts.labs}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="messages" className="gap-2">
            <Mail className="w-4 h-4" />
            Messages
            {counts.messages > 0 && <Badge variant="secondary">{counts.messages}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="tasks" className="gap-2">
            <CheckSquare className="w-4 h-4" />
            Tasks
            {counts.tasks > 0 && <Badge variant="secondary">{counts.tasks}</Badge>}
          </TabsTrigger>
        </TabsList>

        <TabsContent value={activeTab} className="mt-4">
          {loading ? (
            <div className="text-center py-8 text-muted-foreground"><TableSkeleton rows={3} /></div>
          ) : filteredItems.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-12">
                <CheckCircle className="w-12 h-12 text-success mb-4" />
                <h3 className="font-semibold text-lg">All caught up!</h3>
                <p className="text-muted-foreground">No pending items in your inbox</p>
              </CardContent>
            </Card>
          ) : (
            <ScrollArea className="h-[calc(100vh-300px)]">
              <div className="space-y-2">
                {filteredItems.map((item) => {
                  const Icon = getItemIcon(item.type);
                  return (
                    <Card 
                      key={item.id} 
                      className="cursor-pointer hover:bg-accent/50 transition-colors"
                      onClick={() => handleItemClick(item)}
                    >
                      <CardContent className="flex items-center gap-4 p-4">
                        <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                          item.type === 'pending-lab' ? 'bg-warning/10' :
                          item.type === 'unsigned-note' ? 'bg-info/10' :
                          item.type === 'message' ? 'bg-info/10' :
                          'bg-success/10'
                        }`}>
                          <Icon className={`w-5 h-5 ${
                            item.type === 'pending-lab' ? 'text-warning' :
                            item.type === 'unsigned-note' ? 'text-info' :
                            item.type === 'message' ? 'text-info' :
                            'text-success'
                          }`} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium truncate">{item.title}</span>
                            <Badge className={getPriorityColor(item.priority)} variant="secondary">
                              {item.priority}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-4 text-sm text-muted-foreground mt-1">
                            <span>{getTypeLabel(item.type)}</span>
                            {item.patientName && (
                              <>
                                <span>•</span>
                                <span>{item.patientName}</span>
                              </>
                            )}
                            {item.dueDate && (
                              <>
                                <span>•</span>
                                <span className={isPast(item.dueDate) && !isToday(item.dueDate) ? 'text-destructive' : ''}>
                                  {isToday(item.dueDate) ? 'Due today' : 
                                   isTomorrow(item.dueDate) ? 'Due tomorrow' :
                                   isPast(item.dueDate) ? 'Overdue' :
                                   `Due ${format(item.dueDate, 'MMM d')}`}
                                </span>
                              </>
                            )}
                            <span>•</span>
                            <span>{format(item.createdAt, 'MMM d, h:mm a')}</span>
                          </div>
                        </div>
                        <ArrowRight className="w-5 h-5 text-muted-foreground" />
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </ScrollArea>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
