import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Calendar, Clock, Plus, Save, User, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { TableSkeleton } from "@/components/TableSkeleton";

interface ScheduleBlock {
  id: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  isAvailable: boolean;
  notes?: string;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function StaffScheduleView() {
  const { user } = useAuth();
  const [schedule, setSchedule] = useState<ScheduleBlock[]>([]);
  const [loading, setLoading] = useState(true);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingBlock, setEditingBlock] = useState<Partial<ScheduleBlock> | null>(null);
  const [timeOffDialogOpen, setTimeOffDialogOpen] = useState(false);

  useEffect(() => {
    if (user) fetchSchedule();
  }, [user]);

  const fetchSchedule = async () => {
    if (!user) return;
    setLoading(true);

    const { data, error } = await supabase
      .from('staff_schedules')
      .select('*')
      .eq('staff_id', user.id)
      .order('day_of_week', { ascending: true });

    if (error) {
      console.error('Error fetching schedule:', error);
    } else if (data) {
      setSchedule(data.map(s => ({
        id: s.id,
        dayOfWeek: s.day_of_week,
        startTime: s.start_time,
        endTime: s.end_time,
        isAvailable: s.is_available ?? true,
        notes: s.notes || undefined,
      })));
    }
    setLoading(false);
  };

  const handleAddBlock = (dayOfWeek: number) => {
    setEditingBlock({
      dayOfWeek,
      startTime: '09:00',
      endTime: '17:00',
      isAvailable: true,
    });
    setEditDialogOpen(true);
  };

  const handleEditBlock = (block: ScheduleBlock) => {
    setEditingBlock(block);
    setEditDialogOpen(true);
  };

  const handleSaveBlock = async () => {
    if (!user || !editingBlock) return;

    const blockData = {
      staff_id: user.id,
      staff_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Provider',
      day_of_week: editingBlock.dayOfWeek!,
      start_time: editingBlock.startTime!,
      end_time: editingBlock.endTime!,
      is_available: editingBlock.isAvailable ?? true,
      notes: editingBlock.notes || null,
    };

    if (editingBlock.id) {
      const { error } = await supabase
        .from('staff_schedules')
        .update(blockData)
        .eq('id', editingBlock.id);

      if (error) {
        toast.error('Failed to update schedule');
        console.error(error);
      } else {
        toast.success('Schedule updated');
        fetchSchedule();
      }
    } else {
      const { error } = await supabase
        .from('staff_schedules')
        .insert(blockData);

      if (error) {
        toast.error('Failed to add schedule block');
        console.error(error);
      } else {
        toast.success('Schedule block added');
        fetchSchedule();
      }
    }

    setEditDialogOpen(false);
    setEditingBlock(null);
  };

  const handleDeleteBlock = async (id: string) => {
    const { error } = await supabase.from('staff_schedules').delete().eq('id', id);
    if (error) {
      toast.error('Failed to delete schedule block');
    } else {
      toast.success('Schedule block deleted');
      fetchSchedule();
    }
  };

  const getScheduleForDay = (dayOfWeek: number) => {
    return schedule.filter(s => s.dayOfWeek === dayOfWeek);
  };

  const formatTime = (time: string) => {
    const [hours, minutes] = time.split(':');
    const hour = parseInt(hours);
    const ampm = hour >= 12 ? 'PM' : 'AM';
    const hour12 = hour % 12 || 12;
    return `${hour12}:${minutes} ${ampm}`;
  };

  return (
    <div className="flex-1 flex flex-col p-6 overflow-y-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Staff Schedule</h1>
          <p className="text-muted-foreground">Manage your availability and working hours</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setTimeOffDialogOpen(true)}>
            <Calendar className="w-4 h-4 mr-2" />
            Request Time Off
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {DAYS.map((day, index) => (
          <Card key={day}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center justify-between">
                <span>{day}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => handleAddBlock(index)}
                >
                  <Plus className="w-4 h-4" />
                </Button>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <TableSkeleton rows={4} />
              ) : getScheduleForDay(index).length === 0 ? (
                <div className="text-sm text-muted-foreground py-4 text-center">
                  No hours set
                </div>
              ) : (
                <div className="space-y-2">
                  {getScheduleForDay(index).map(block => (
                    <div
                      key={block.id}
                      onClick={() => handleEditBlock(block)}
                      className={`p-3 rounded-lg cursor-pointer transition-colors ${
                        block.isAvailable 
                          ? 'bg-primary/10 border border-primary/20 hover:bg-primary/20' 
                          : 'bg-muted border border-border hover:bg-muted/80'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Clock className="w-4 h-4 text-muted-foreground" />
                          <span className="text-sm font-medium">
                            {formatTime(block.startTime)} - {formatTime(block.endTime)}
                          </span>
                        </div>
                        {!block.isAvailable && (
                          <Badge variant="secondary" className="text-xs">Blocked</Badge>
                        )}
                      </div>
                      {block.notes && (
                        <p className="text-xs text-muted-foreground mt-1 truncate">
                          {block.notes}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Edit Schedule Block Dialog */}
      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingBlock?.id ? 'Edit Schedule Block' : 'Add Schedule Block'}
            </DialogTitle>
          </DialogHeader>
          {editingBlock && (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Day</Label>
                <Select 
                  value={String(editingBlock.dayOfWeek)} 
                  onValueChange={(v) => setEditingBlock(prev => ({ ...prev!, dayOfWeek: parseInt(v) }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DAYS.map((day, index) => (
                      <SelectItem key={day} value={String(index)}>{day}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Start Time</Label>
                  <Input
                    type="time"
                    value={editingBlock.startTime}
                    onChange={(e) => setEditingBlock(prev => ({ ...prev!, startTime: e.target.value }))}
                  />
                </div>
                <div className="space-y-2">
                  <Label>End Time</Label>
                  <Input
                    type="time"
                    value={editingBlock.endTime}
                    onChange={(e) => setEditingBlock(prev => ({ ...prev!, endTime: e.target.value }))}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <Label>Available for Appointments</Label>
                <Switch
                  checked={editingBlock.isAvailable}
                  onCheckedChange={(checked) => setEditingBlock(prev => ({ ...prev!, isAvailable: checked }))}
                />
              </div>
              <div className="space-y-2">
                <Label>Notes (optional)</Label>
                <Textarea
                  placeholder="e.g., Telehealth only, Admin time..."
                  value={editingBlock.notes || ''}
                  onChange={(e) => setEditingBlock(prev => ({ ...prev!, notes: e.target.value }))}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            {editingBlock?.id && (
              <Button
                variant="ghost"
                className="mr-auto text-destructive hover:text-destructive"
                onClick={() => {
                  handleDeleteBlock(editingBlock.id!);
                  setEditDialogOpen(false);
                }}
              >
                <Trash2 className="w-4 h-4 mr-2" />
                Delete
              </Button>
            )}
            <Button variant="outline" onClick={() => setEditDialogOpen(false)}>Cancel</Button>
            <Button variant="medical" onClick={handleSaveBlock}>
              <Save className="w-4 h-4 mr-2" />
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Time Off Request Dialog */}
      <Dialog open={timeOffDialogOpen} onOpenChange={setTimeOffDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request Time Off</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Start Date</Label>
                <Input type="date" />
              </div>
              <div className="space-y-2">
                <Label>End Date</Label>
                <Input type="date" />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Type</Label>
              <Select defaultValue="vacation">
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="vacation">Vacation</SelectItem>
                  <SelectItem value="sick">Sick Leave</SelectItem>
                  <SelectItem value="personal">Personal</SelectItem>
                  <SelectItem value="conference">Conference/CME</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea placeholder="Optional notes..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTimeOffDialogOpen(false)}>Cancel</Button>
            <Button variant="medical" onClick={() => {
              toast.success('Time off request submitted');
              setTimeOffDialogOpen(false);
            }}>
              Submit Request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
