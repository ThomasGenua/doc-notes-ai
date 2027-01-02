import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { Textarea } from "@/components/ui/textarea";
import { Plus, Clock, User, Calendar as CalendarIcon, CheckCircle, X, Phone } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { Patient } from "@/types/medical";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { TableSkeleton } from "@/components/TableSkeleton";

interface WaitlistEntry {
  id: string;
  patientId?: string;
  patientName: string;
  preferredDateStart?: Date;
  preferredDateEnd?: Date;
  preferredTime: 'morning' | 'afternoon' | 'any';
  appointmentType: string;
  notes?: string;
  status: 'waiting' | 'notified' | 'scheduled' | 'cancelled';
  createdAt: Date;
}

interface WaitlistViewProps {
  patients: Patient[];
  onScheduleFromWaitlist: (entry: WaitlistEntry) => void;
}

const appointmentTypes = [
  { value: 'new-patient', label: 'New Patient' },
  { value: 'follow-up', label: 'Follow-up' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'telehealth', label: 'Telehealth' },
  { value: 'annual-physical', label: 'Annual Physical' },
];

export function WaitlistView({ patients, onScheduleFromWaitlist }: WaitlistViewProps) {
  const { user } = useAuth();
  const [entries, setEntries] = useState<WaitlistEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>("waiting");
  const [formData, setFormData] = useState({
    patientId: "",
    patientName: "",
    preferredDateStart: undefined as Date | undefined,
    preferredDateEnd: undefined as Date | undefined,
    preferredTime: "any" as 'morning' | 'afternoon' | 'any',
    appointmentType: "follow-up",
    notes: "",
  });

  useEffect(() => {
    if (user) fetchWaitlist();
  }, [user]);

  const fetchWaitlist = async () => {
    if (!user) return;
    setLoading(true);

    const { data, error } = await api
      .from('appointment_waitlist')
      .select('*')
      .eq('physician_id', user.id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching waitlist:', error);
    } else if (data) {
      setEntries(data.map(e => ({
        id: e.id,
        patientId: e.patient_id || undefined,
        patientName: e.patient_name,
        preferredDateStart: e.preferred_date_start ? new Date(e.preferred_date_start) : undefined,
        preferredDateEnd: e.preferred_date_end ? new Date(e.preferred_date_end) : undefined,
        preferredTime: e.preferred_time as 'morning' | 'afternoon' | 'any',
        appointmentType: e.appointment_type,
        notes: e.notes || undefined,
        status: e.status as WaitlistEntry['status'],
        createdAt: new Date(e.created_at),
      })));
    }
    setLoading(false);
  };

  const handlePatientSelect = (patientId: string) => {
    const patient = patients.find(p => p.id === patientId);
    if (patient) {
      setFormData({
        ...formData,
        patientId,
        patientName: `${patient.firstName} ${patient.lastName}`,
      });
    }
  };

  const handleAdd = async () => {
    if (!user || !formData.patientName.trim()) {
      toast.error("Please enter a patient name");
      return;
    }

    try {
      const {error} = await api.from('appointment_waitlist').insert({
        physician_id: user.id,
        patient_id: formData.patientId || null,
        patient_name: formData.patientName.trim(),
        preferred_date_start: formData.preferredDateStart?.toISOString().split('T')[0] || null,
        preferred_date_end: formData.preferredDateEnd?.toISOString().split('T')[0] || null,
        preferred_time: formData.preferredTime,
        appointment_type: formData.appointmentType,
        notes: formData.notes || null,
      });

      if (error) throw new Error(error.message);
      toast.success("Added to waitlist");
      setModalOpen(false);
      setFormData({
        patientId: "",
        patientName: "",
        preferredDateStart: undefined,
        preferredDateEnd: undefined,
        preferredTime: "any",
        appointmentType: "follow-up",
        notes: "",
      });
      fetchWaitlist();
    } catch (error) {
      toast.error("Failed to add to waitlist");
    }
  };

  const handleUpdateStatus = async (id: string, status: WaitlistEntry['status']) => {
    const { error } = await api.from('appointment_waitlist').update({ status }).eq('id', id);
    if (error) { toast.error(`Could not update this entry: ${error.message}`); return; }
    toast.success(`Status updated to ${status}`);
    fetchWaitlist();
  };

  const handleDelete = async (id: string) => {
    const { error } = await api.from('appointment_waitlist').delete().eq('id', id);
    if (error) { toast.error(`Could not remove this entry: ${error.message}`); return; }
    toast.success("Removed from waitlist");
    fetchWaitlist();
  };

  const filteredEntries = entries.filter(e => 
    statusFilter === "all" || e.status === statusFilter
  );

  const getStatusBadge = (status: WaitlistEntry['status']) => {
    const colors: Record<string, string> = {
      waiting: "bg-warning/10 text-warning",
      notified: "bg-info/10 text-info",
      scheduled: "bg-success/10 text-success",
      cancelled: "bg-muted text-muted-foreground",
    };
    return <span className={cn("px-2 py-1 rounded-full text-xs font-medium", colors[status])}>{status}</span>;
  };

  const waitingCount = entries.filter(e => e.status === 'waiting').length;

  return (
    <div className="flex-1 flex flex-col p-4 md:p-6 overflow-hidden">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Appointment Waitlist</h1>
          <p className="text-muted-foreground">{waitingCount} {waitingCount === 1 ? 'patient' : 'patients'} waiting</p>
        </div>
        <Button variant="medical" onClick={() => setModalOpen(true)}>
          <Plus className="w-4 h-4 mr-2" />
          Add to Waitlist
        </Button>
      </div>

      {/* Filters */}
      <div className="flex gap-4 mb-4">
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[180px]">
            <SelectValue placeholder="Filter by status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="waiting">Waiting</SelectItem>
            <SelectItem value="notified">Notified</SelectItem>
            <SelectItem value="scheduled">Scheduled</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Waitlist */}
      <div className="flex-1 overflow-y-auto space-y-3">
        {loading ? (
          <TableSkeleton rows={5} />
        ) : filteredEntries.length === 0 ? (
          <Card className="p-12 text-center">
            <Clock className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium text-foreground mb-2">No waitlist entries</h3>
            <p className="text-muted-foreground mb-4">Add patients who are waiting for an opening</p>
            <Button variant="outline" onClick={() => setModalOpen(true)}>
              <Plus className="w-4 h-4 mr-2" />
              Add to Waitlist
            </Button>
          </Card>
        ) : (
          filteredEntries.map((entry) => (
            <Card key={entry.id}>
              <CardContent className="p-4">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="w-12 h-12 shrink-0 rounded-xl bg-primary/10 flex items-center justify-center">
                    <User className="w-6 h-6 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <h3 className="font-medium text-foreground break-words">{entry.patientName}</h3>
                      {getStatusBadge(entry.status)}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                      <span className="capitalize">{entry.appointmentType.replace('-', ' ')}</span>
                      {entry.preferredDateStart && (
                        <span className="flex items-center gap-1">
                          <CalendarIcon className="w-3 h-3" />
                          {format(entry.preferredDateStart, "MMM d")}
                          {entry.preferredDateEnd && ` - ${format(entry.preferredDateEnd, "MMM d")}`}
                        </span>
                      )}
                      <span className="capitalize">{entry.preferredTime === 'any' ? 'Any time' : entry.preferredTime}</span>
                    </div>
                    {entry.notes && (
                      <p className="text-sm text-muted-foreground mt-1 truncate">{entry.notes}</p>
                    )}
                  </div>
                  <div className="flex w-full gap-2 sm:w-auto">
                    {entry.status === 'waiting' && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleUpdateStatus(entry.id, 'notified')}
                        >
                          <Phone className="w-4 h-4 mr-1" />
                          Notify
                        </Button>
                        <Button
                          size="sm"
                          variant="medical"
                          onClick={() => onScheduleFromWaitlist(entry)}
                        >
                          <CalendarIcon className="w-4 h-4 mr-1" />
                          Schedule
                        </Button>
                      </>
                    )}
                    {entry.status === 'notified' && (
                      <Button
                        size="sm"
                        variant="medical"
                        onClick={() => onScheduleFromWaitlist(entry)}
                      >
                        <CheckCircle className="w-4 h-4 mr-1" />
                        Schedule
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleDelete(entry.id)}
                      className="text-destructive hover:text-destructive"
                    >
                      <X className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      {/* Add Modal */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add to Waitlist</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Select Patient</Label>
              <Select value={formData.patientId} onValueChange={handlePatientSelect}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose patient..." />
                </SelectTrigger>
                <SelectContent>
                  {patients.map((patient) => (
                    <SelectItem key={patient.id} value={patient.id}>
                      {patient.firstName} {patient.lastName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Or Enter Patient Name *</Label>
              <Input
                placeholder="Patient name"
                value={formData.patientName}
                onChange={(e) => setFormData({ ...formData, patientName: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Preferred Start Date</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className={cn("w-full justify-start text-left font-normal", !formData.preferredDateStart && "text-muted-foreground")}>
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {formData.preferredDateStart ? format(formData.preferredDateStart, "MMM d") : "Pick date"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={formData.preferredDateStart}
                      onSelect={(d) => setFormData({ ...formData, preferredDateStart: d })}
                      disabled={(date) => date < new Date()}
                      className="pointer-events-auto"
                    />
                  </PopoverContent>
                </Popover>
              </div>
              <div className="space-y-2">
                <Label>Preferred End Date</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className={cn("w-full justify-start text-left font-normal", !formData.preferredDateEnd && "text-muted-foreground")}>
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {formData.preferredDateEnd ? format(formData.preferredDateEnd, "MMM d") : "Pick date"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={formData.preferredDateEnd}
                      onSelect={(d) => setFormData({ ...formData, preferredDateEnd: d })}
                      disabled={(date) => date < new Date()}
                      className="pointer-events-auto"
                    />
                  </PopoverContent>
                </Popover>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Preferred Time</Label>
                <Select value={formData.preferredTime} onValueChange={(v: any) => setFormData({ ...formData, preferredTime: v })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">Any Time</SelectItem>
                    <SelectItem value="morning">Morning</SelectItem>
                    <SelectItem value="afternoon">Afternoon</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Appointment Type</Label>
                <Select value={formData.appointmentType} onValueChange={(v) => setFormData({ ...formData, appointmentType: v })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {appointmentTypes.map((type) => (
                      <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea
                placeholder="Additional notes..."
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                rows={2}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button variant="medical" onClick={handleAdd}>Add to Waitlist</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
