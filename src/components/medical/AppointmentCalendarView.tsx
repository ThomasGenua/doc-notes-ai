import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  addDays, addMonths, addWeeks, endOfDay, endOfMonth, endOfWeek, format,
  isSameDay, isSameMonth, setHours, setMinutes, startOfDay,
  startOfMonth, startOfWeek, subMonths, subWeeks,
} from "date-fns";
import {
  Activity, AlertCircle, CalendarDays, ChevronLeft, ChevronRight, Clock3, Plus,
  Stethoscope, UserRound, Video,
} from "lucide-react";
import { WorkspaceTitle } from "./WorkspaceTitle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api/client";
import { clinicDateTime, clinicToday, formatClinicTime } from "@/lib/clinicTime";
import { cn } from "@/lib/utils";
import type { Appointment } from "@/types/medical";
import { BookAppointmentDialog } from "./BookAppointmentDialog";

type CalendarMode = "month" | "week" | "day";

const TYPE_COLOURS: Record<Appointment["appointmentType"], string> = {
  "new-patient": "#2563eb",
  "follow-up": "#0f9f95",
  urgent: "#dc2626",
  telehealth: "#7c3aed",
  "annual-physical": "#d97706",
};

const QUICK_APPOINTMENTS: Array<{
  label: string;
  description: string;
  type: Appointment["appointmentType"];
  color: string;
  icon: typeof Stethoscope;
}> = [
  { label: "New patient", description: "Initial patient visit", type: "new-patient", color: "#2563eb", icon: UserRound },
  { label: "Follow-up", description: "Review or ongoing care", type: "follow-up", color: "#0f9f95", icon: Stethoscope },
  { label: "Urgent visit", description: "Time-sensitive clinical visit", type: "urgent", color: "#dc2626", icon: AlertCircle },
  { label: "Telehealth", description: "Remote patient visit", type: "telehealth", color: "#7c3aed", icon: Video },
  { label: "Annual physical", description: "Preventive health visit", type: "annual-physical", color: "#d97706", icon: Activity },
];

const TIME_SLOTS = Array.from({ length: 24 }, (_, index) => {
  const hour = 7 + Math.floor(index / 2);
  const minute = (index % 2) * 30;
  return { hour, minute, label: format(setMinutes(setHours(new Date(), hour), minute), "h:mm a") };
});

function slotOn(date: Date, hour = 9, minute = 0): Date {
  return setMinutes(setHours(new Date(date), hour), minute);
}

function clinicCalendarSlot(instant: Date): Date {
  const [date, time] = formatClinicTime(instant, "yyyy-MM-dd HH:mm").split(" ");
  return new Date(`${date}T${time}:00`);
}

function mapAppointment(row: Record<string, any>): Appointment {
  return {
    id: row.id,
    patientId: row.patient_id || undefined,
    patientName: row.patient_name,
    appointmentType: row.appointment_type as Appointment["appointmentType"],
    scheduledAt: new Date(row.scheduled_at),
    durationMinutes: row.duration_minutes,
    status: row.status as Appointment["status"],
    notes: row.notes || undefined,
    calendarColor: row.calendar_color || undefined,
    isRecurring: row.is_recurring || false,
    recurrencePattern: row.recurrence_pattern as Appointment["recurrencePattern"],
    recurrenceEndDate: row.recurrence_end_date ? new Date(row.recurrence_end_date) : undefined,
    overlapOverride: row.overlap_override || false,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

function appointmentColour(appointment: Appointment): string {
  return appointment.calendarColor || TYPE_COLOURS[appointment.appointmentType] || "#0f9f95";
}

export function AppointmentCalendarView({ onOpenQueue }: { onOpenQueue?: () => void }) {
  const { user } = useAuth();
  const [mode, setMode] = useState<CalendarMode>("month");
  const [focusDate, setFocusDate] = useState(clinicToday);
  const [selectedSlot, setSelectedSlot] = useState(() => slotOn(clinicToday()));
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const requestId = useRef(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingAppointment, setEditingAppointment] = useState<Appointment | null>(null);
  const [defaultType, setDefaultType] = useState<Appointment["appointmentType"]>("follow-up");
  const [defaultColor, setDefaultColor] = useState("#0f9f95");

  const visibleRange = useMemo(() => {
    if (mode === "month") {
      return {
        start: startOfWeek(startOfMonth(focusDate), { weekStartsOn: 1 }),
        end: endOfWeek(endOfMonth(focusDate), { weekStartsOn: 1 }),
      };
    }
    if (mode === "week") {
      return {
        start: startOfWeek(focusDate, { weekStartsOn: 1 }),
        end: endOfWeek(focusDate, { weekStartsOn: 1 }),
      };
    }
    return { start: startOfDay(focusDate), end: endOfDay(focusDate) };
  }, [focusDate, mode]);

  const fetchAppointments = useCallback(async () => {
    if (!user) return;
    const id = ++requestId.current;
    setLoading(true);
    const rangeStart = clinicDateTime(visibleRange.start, "00:00");
    const rangeEnd = clinicDateTime(addDays(visibleRange.end, 1), "00:00");
    const { data, error } = await api
      .from("appointments")
      .select("*")
      .eq("physician_id", user.id)
      .gte("scheduled_at", rangeStart.toISOString())
      .lt("scheduled_at", rangeEnd.toISOString())
      .order("scheduled_at", { ascending: true });
    if (id !== requestId.current) return;
    setLoadError(Boolean(error));
    setAppointments(data ? data.map(mapAppointment) : []);
    setLoading(false);
  }, [user, visibleRange]);

  useEffect(() => {
    void fetchAppointments();
    return () => { requestId.current += 1; };
  }, [fetchAppointments]);

  const monthDays = useMemo(() => {
    const days: Date[] = [];
    for (let date = visibleRange.start; date <= visibleRange.end; date = addDays(date, 1)) {
      days.push(date);
    }
    return days;
  }, [visibleRange]);

  const weekDays = useMemo(() => {
    const start = startOfWeek(focusDate, { weekStartsOn: 1 });
    return Array.from({ length: 7 }, (_, index) => addDays(start, index));
  }, [focusDate]);

  const appointmentsOn = (date: Date) =>
    appointments.filter((appointment) =>
      formatClinicTime(appointment.scheduledAt, "yyyy-MM-dd") === format(date, "yyyy-MM-dd"),
    );

  const appointmentsAt = (date: Date, hour: number, minute: number) =>
    appointments.filter((appointment) =>
      formatClinicTime(appointment.scheduledAt, "yyyy-MM-dd") === format(date, "yyyy-MM-dd")
      && formatClinicTime(appointment.scheduledAt, "HH:mm")
        === `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    );

  const openNew = (
    date: Date,
    type: Appointment["appointmentType"] = "follow-up",
    color = TYPE_COLOURS[type],
  ) => {
    setSelectedSlot(date);
    setFocusDate(date);
    setEditingAppointment(null);
    setDefaultType(type);
    setDefaultColor(color);
    setDialogOpen(true);
  };

  const openExisting = (appointment: Appointment) => {
    const calendarSlot = clinicCalendarSlot(appointment.scheduledAt);
    setSelectedSlot(calendarSlot);
    setFocusDate(calendarSlot);
    setEditingAppointment(appointment);
    setDefaultType(appointment.appointmentType);
    setDefaultColor(appointmentColour(appointment));
    setDialogOpen(true);
  };

  const dropQuickAppointment = (event: DragEvent<HTMLElement>, date: Date) => {
    event.preventDefault();
    const type = event.dataTransfer.getData("application/x-gptdoc-appointment-type") as Appointment["appointmentType"];
    if (!TYPE_COLOURS[type]) return;
    const color = event.dataTransfer.getData("application/x-gptdoc-appointment-color") || TYPE_COLOURS[type];
    openNew(date, type, color);
  };

  const movePrevious = () => {
    const next = mode === "month"
      ? subMonths(focusDate, 1)
      : mode === "week"
        ? subWeeks(focusDate, 1)
        : addDays(focusDate, -1);
    setFocusDate(next);
    setSelectedSlot(slotOn(next));
  };

  const moveNext = () => {
    const next = mode === "month"
      ? addMonths(focusDate, 1)
      : mode === "week"
        ? addWeeks(focusDate, 1)
        : addDays(focusDate, 1);
    setFocusDate(next);
    setSelectedSlot(slotOn(next));
  };

  const title = mode === "month"
    ? format(focusDate, "MMMM yyyy")
    : mode === "week"
      ? `${format(weekDays[0], "MMM d")} – ${format(weekDays[6], "MMM d, yyyy")}`
      : format(focusDate, "EEEE, MMMM d, yyyy");

  const renderAppointment = (appointment: Appointment, compact = false) => (
    <button
      key={appointment.id}
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        openExisting(appointment);
      }}
      className={cn(
        "min-h-10 w-full min-w-0 rounded-md border border-l-4 bg-card px-0.5 py-1 text-left text-foreground shadow-sm hover:bg-muted sm:px-2",
        appointment.status === "cancelled" && "text-muted-foreground line-through",
      )}
      style={{ borderLeftColor: appointmentColour(appointment) }}
      title={`${appointment.patientName} · ${formatClinicTime(appointment.scheduledAt, "h:mm a")}`}
    >
      <span className="block truncate text-[11px] font-semibold">
        {formatClinicTime(appointment.scheduledAt, "h:mm a")} {compact ? "" : `· ${appointment.patientName}`}
      </span>
      {!compact && <span className="block truncate text-xs text-muted-foreground">{appointment.durationMinutes} min</span>}
    </button>
  );

  const renderMonth = () => (
    <div className="min-w-0">
      <div className="grid grid-cols-7 border-b border-l border-border">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
          <div key={day} className="border-r bg-sun-wash/65 px-0.5 py-2 sm:px-2 text-center text-xs font-semibold text-muted-foreground">
            {day}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 border-l border-border">
        {monthDays.map((day) => {
          const dayAppointments = appointmentsOn(day);
          return (
            <div
              key={day.toISOString()}
              role="button"
              tabIndex={0}
              onClick={() => openNew(slotOn(day))}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => dropQuickAppointment(event, slotOn(day))}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") openNew(slotOn(day));
              }}
              className={cn(
                "min-h-16 min-w-0 cursor-pointer border-b border-r p-0 sm:min-h-24 sm:p-1.5 transition-colors hover:bg-primary/5",
                !isSameMonth(day, focusDate) && "bg-muted/25 text-muted-foreground",
                isSameDay(day, clinicToday()) && "bg-primary/5",
              )}
              aria-label={`Add appointment on ${format(day, "MMMM d, yyyy")}`}
            >
              <div className="mb-1 flex items-center justify-between">
                <span className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-full text-sm font-medium",
                  isSameDay(day, clinicToday()) && "bg-primary text-primary-foreground",
                )}>
                  {format(day, "d")}
                </span>
                {dayAppointments.length > 0 && <span className="text-[10px] text-muted-foreground">{dayAppointments.length}</span>}
              </div>
              <div className="space-y-1">
                {dayAppointments.slice(0, 3).map((appointment) => renderAppointment(appointment, true))}
                {dayAppointments.length > 3 && (
                  <span className="block px-1 text-[11px] font-medium text-muted-foreground">+{dayAppointments.length - 3} more</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  const renderWeek = () => (
    <div className="min-w-0">
      <div className="calendar-week-row border-b border-l border-border">
        <div className="border-r border-border bg-muted/40" />
        {weekDays.map((day) => (
          <button
            key={day.toISOString()}
            type="button"
            onClick={() => {
              setFocusDate(day);
              setSelectedSlot(slotOn(day));
              setMode("day");
            }}
            className={cn("min-w-0 border-r bg-sun-wash/65 px-0 py-3 sm:px-2 text-center hover:bg-primary/10", isSameDay(day, clinicToday()) && "text-primary")}
          >
            <span className="block text-xs font-medium uppercase">{format(day, "EEE")}</span>
            <span className="mt-1 block text-lg font-semibold">{format(day, "d")}</span>
          </button>
        ))}
      </div>
      {TIME_SLOTS.map((slot) => (
        <div key={`${slot.hour}:${slot.minute}`} className="calendar-week-row border-l border-border">
          <div className="border-b border-r border-border px-2 py-3 text-right text-xs text-muted-foreground">{slot.label}</div>
          {weekDays.map((day) => {
            const slotAppointments = appointmentsAt(day, slot.hour, slot.minute);
            return (
              <div
                key={day.toISOString()}
                role="button"
                tabIndex={0}
                onClick={() => openNew(slotOn(day, slot.hour, slot.minute))}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => dropQuickAppointment(event, slotOn(day, slot.hour, slot.minute))}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === "Enter" || event.key === " ") openNew(slotOn(day, slot.hour, slot.minute));
                }}
                className="min-h-14 cursor-pointer space-y-1 border-b border-r p-px hover:bg-primary/5 sm:p-1"
                aria-label={`Add appointment ${format(day, "EEEE MMMM d")} at ${slot.label}`}
              >
                {slotAppointments.map((appointment) => renderAppointment(appointment))}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );

  const renderDay = () => (
    <div className="min-w-0">
      <div className="grid grid-cols-[6rem_minmax(0,1fr)] border-b border-l border-border">
        <div className="border-r border-border bg-muted/40" />
        <div className="border-r border-border bg-muted/40 px-4 py-3 text-center font-semibold">
          {format(focusDate, "EEEE, MMMM d")}
        </div>
      </div>
      {TIME_SLOTS.map((slot) => {
        const slotAppointments = appointmentsAt(focusDate, slot.hour, slot.minute);
        return (
          <div key={`${slot.hour}:${slot.minute}`} className="grid grid-cols-[6rem_minmax(0,1fr)] border-l border-border">
            <div className="border-b border-r border-border px-3 py-4 text-right text-sm text-muted-foreground">{slot.label}</div>
            <div
              role="button"
              tabIndex={0}
              onClick={() => openNew(slotOn(focusDate, slot.hour, slot.minute))}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => dropQuickAppointment(event, slotOn(focusDate, slot.hour, slot.minute))}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") openNew(slotOn(focusDate, slot.hour, slot.minute));
              }}
              className="min-h-16 cursor-pointer space-y-1 border-b border-r border-border p-1.5 hover:bg-primary/5"
              aria-label={`Add appointment at ${slot.label}`}
            >
              {slotAppointments.map((appointment) => renderAppointment(appointment))}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6">
      <div className="mb-5">
        <WorkspaceTitle icon={CalendarDays} tone="tone-sun" title="Calendar" description="Click any date or time to schedule an appointment." />
      </div>

      <div className="grid min-w-0 gap-5 2xl:grid-cols-[minmax(0,1fr)_19rem]">
        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="space-y-4 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Button variant="outline" size="icon" onClick={movePrevious} aria-label="Previous period"><ChevronLeft className="h-4 w-4" /></Button>
                <Button variant="outline" size="icon" onClick={moveNext} aria-label="Next period"><ChevronRight className="h-4 w-4" /></Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    const today = clinicToday();
                    setFocusDate(today);
                    setSelectedSlot(slotOn(today));
                  }}
                >
                  Today
                </Button>
              </div>
              <CardTitle className="text-center text-xl">{title}</CardTitle>
              <div className="flex rounded-full border bg-muted/50 p-1">
                {(["month", "week", "day"] as CalendarMode[]).map((view) => (
                  <Button
                    key={view}
                    type="button"
                    size="sm"
                    variant={mode === view ? "secondary" : "ghost"}
                    className="capitalize" aria-pressed={mode === view}
                    onClick={() => setMode(view)}
                  >
                    {view}
                  </Button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="max-h-[68vh] overflow-auto">
              {loading ? (
                <div className="flex h-80 items-center justify-center text-sm text-muted-foreground">Loading appointments…</div>
              ) : loadError ? (
                <div role="alert" className="space-y-3 p-6 text-center"><p>Could not load appointments.</p><Button variant="outline" onClick={() => void fetchAppointments()}>Try again</Button></div>
              ) : mode === "month" ? renderMonth() : mode === "week" ? renderWeek() : renderDay()}
            </div>
          </CardContent>
        </Card>

        <aside className="space-y-4">
          <Button variant="medical" size="lg" className="w-full" onClick={() => openNew(selectedSlot)}>
            <Plus className="mr-2 h-4 w-4" />
            New Appointment
          </Button>
          {onOpenQueue && <Button variant="outline" className="w-full" onClick={onOpenQueue}>Today’s visit queue</Button>}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Quick add</CardTitle>
              <p className="text-sm text-muted-foreground">
                Click one for {format(selectedSlot, "MMM d")}, or drag it onto a calendar date or time.
              </p>
            </CardHeader>
            <CardContent className="space-y-2">
              {QUICK_APPOINTMENTS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.type}
                    type="button"
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData("application/x-gptdoc-appointment-type", item.type);
                      event.dataTransfer.setData("application/x-gptdoc-appointment-color", item.color);
                      event.dataTransfer.effectAllowed = "copy";
                    }}
                    onClick={() => openNew(selectedSlot, item.type, item.color)}
                    className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-left transition-colors hover:border-primary/30 hover:bg-muted/40"
                  >
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border-l-4 bg-muted text-foreground" style={{ borderLeftColor: item.color }}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{item.label}</span>
                      <span className="block truncate text-xs text-muted-foreground">{item.description}</span>
                    </span>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex items-start gap-3 p-4 text-sm text-muted-foreground">
              <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <p>Week and day views use 30-minute slots from 7:00 AM to 7:00 PM.</p>
            </CardContent>
          </Card>
        </aside>
      </div>

      <BookAppointmentDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        selectedDate={selectedSlot}
        appointment={editingAppointment}
        defaultType={defaultType}
        defaultColor={defaultColor}
        onBooked={() => void fetchAppointments()}
      />
    </div>
  );
}
