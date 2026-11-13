// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { clinicDateTime } from '@/lib/clinicTime';

const deviceZone = vi.hoisted(() => vi.fn(() => 'America/Toronto'));
vi.mock('@/lib/clinicTime', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/clinicTime')>(),
  browserTimeZone: deviceZone,
}));

/**
 * The appointment dialog edits a visit that may have moved on since it was
 * opened, so what it writes matters as much as what it shows: an edit must not
 * send back the status it was opened with, cancelling must be confirmed and
 * only offered where it can succeed, and a refusal must say what it was.
 */

type Row = Record<string, unknown>;
type WriteError = { code?: string; status?: number; message: string } | null;

const writes: Array<{ kind: 'insert' | 'update'; table: string; values: Row; id?: unknown }> = [];
let writeError: WriteError = null;
/** What patient_notes / encounter_recordings say about the visit. */
let filed = { notes: false, recordings: false };
let filedError = false;

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      let pending: { kind: 'insert' | 'update'; values: Row; id?: unknown } | null = null;
      chain.then = (resolve: (value: unknown) => unknown) => {
        if (pending) {
          writes.push({ ...pending, table });
          return resolve({ data: writeError ? null : { id: 'apt-1' }, error: writeError });
        }
        if (table === 'patient_notes') {
          return resolve({ data: filed.notes ? [{ id: 'n1' }] : [], error: filedError ? { message: 'boom' } : null });
        }
        if (table === 'encounter_recordings') {
          return resolve({ data: filed.recordings ? [{ id: 'r1' }] : [], error: null });
        }
        return resolve({ data: [], error: null });
      };
      for (const method of ['select', 'order', 'limit', 'single']) chain[method] = () => chain;
      chain.eq = (_column: string, id: unknown) => {
        if (pending) pending.id = id;
        return chain;
      };
      chain.update = (values: Row) => {
        pending = { kind: 'update', values };
        return chain;
      };
      chain.insert = (values: Row) => {
        pending = { kind: 'insert', values };
        return chain;
      };
      return chain;
    },
  },
}));

const toastError = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError, success: toastSuccess } }));

const { USER } = vi.hoisted(() => ({ USER: { id: 'phys-1' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: USER }) }));
const { AUDIT } = vi.hoisted(() => ({ AUDIT: { logAction: async () => undefined } }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => AUDIT }));

const { BookAppointmentDialog } = await import('./BookAppointmentDialog');

const PATIENTS = [
  { id: 'pat-1', firstName: 'Ana', lastName: 'First' },
  { id: 'pat-2', firstName: 'Bo', lastName: 'Second' },
] as never;

// 11:00 in Toronto (UTC-4 in September).
const NOW = new Date('2026-09-29T15:00:00Z');
const DAY = new Date('2026-09-29T12:00:00');

function visit(overrides: Row = {}) {
  return {
    id: 'apt-1',
    patientId: 'pat-1',
    patientName: 'Ana First',
    appointmentType: 'follow-up',
    scheduledAt: new Date('2026-09-29T14:00:00Z'), // 10:00
    durationMinutes: 30,
    status: 'scheduled',
    ...overrides,
  } as never;
}

const onOpenChange = vi.fn();
const onBooked = vi.fn();

function renderDialog(appointment: unknown = null) {
  return render(
    <BookAppointmentDialog
      open
      onOpenChange={onOpenChange}
      patients={PATIENTS}
      selectedDate={DAY}
      appointment={appointment as never}
      onBooked={onBooked}
    />,
  );
}

const patientPicker = () => screen.getByRole('combobox', { name: 'Patient' });

it('refuses an ambiguous clinic time instead of silently picking a DST offset', async () => {
  renderDialog(visit({ scheduledAt: new Date('2026-11-01T05:30:00Z') }));
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('This clinic time is invalid or ambiguous because of a clock change. Choose another time.'));
  expect(writes).toHaveLength(0);
});

beforeAll(() => {
  // jsdom lacks what Radix's select needs to open and choose an option.
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
});

beforeEach(() => {
  deviceZone.mockReturnValue('America/Toronto');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  writes.length = 0;
  writeError = null;
  filed = { notes: false, recordings: false };
  filedError = false;
  toastError.mockReset();
  toastSuccess.mockReset();
  onOpenChange.mockReset();
  onBooked.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('editing a visit', () => {
  it('writes what the dialog changes and not the status it was opened with', async () => {
    renderDialog(visit({ status: 'checked-in' }));
    await waitFor(() => expect(patientPicker().hasAttribute('disabled')).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    const { values, id } = writes[0]!;
    expect(id).toBe('apt-1');
    // The visit may have moved on since this was opened; putting its old
    // status back would ask the database to move it backwards.
    expect(values).not.toHaveProperty('status');
    expect(values).not.toHaveProperty('physician_id');
    expect(values).not.toHaveProperty('patient_id');
    expect(values).toMatchObject({ appointment_type: 'follow-up', duration_minutes: 30 });
  });

  it('books a new visit as scheduled, for the signed-in clinician', async () => {
    renderDialog(null);
    fireEvent.click(screen.getByRole('combobox', { name: 'Patient' }));
    fireEvent.click(await screen.findByRole('option', { name: /First, Ana/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Book Appointment' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      kind: 'insert',
      values: { status: 'scheduled', physician_id: 'phys-1', patient_id: 'pat-1' },
    });
  });

  it('books the day the clinician picked, not only the day the schedule was showing', async () => {
    renderDialog(null);
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-10-06' } });
    fireEvent.click(screen.getByRole('combobox', { name: 'Patient' }));
    fireEvent.click(await screen.findByRole('option', { name: /First, Ana/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Book Appointment' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.values.scheduled_at).toBe(clinicDateTime(new Date('2026-10-06T12:00:00'), '10:00').toISOString());
  });

  it('books the chart that opened it and does not offer another patient', async () => {
    render(
      <BookAppointmentDialog
        open
        onOpenChange={onOpenChange}
        patients={PATIENTS}
        selectedDate={DAY}
        presetPatientId="pat-2"
        onBooked={onBooked}
      />,
    );
    await waitFor(() => expect(patientPicker().hasAttribute('disabled')).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Book Appointment' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      kind: 'insert',
      values: { patient_id: 'pat-2', patient_name: 'Bo Second', status: 'scheduled' },
    });
  });
});

describe('the patient picker', () => {
  it('is disabled, with the reason, once the patient has been checked in', async () => {
    renderDialog(visit({ status: 'checked-in' }));
    await waitFor(() => expect(patientPicker().hasAttribute('disabled')).toBe(true));
    expect(
      screen.getByText('The patient cannot be changed once the visit has started or a note or recording is filed against it.'),
    ).toBeTruthy();
  });

  it('is disabled when a note is filed against a visit that is still booked', async () => {
    filed = { notes: true, recordings: false };
    renderDialog(visit());
    await waitFor(() => expect(patientPicker().hasAttribute('disabled')).toBe(true));
  });

  it('is disabled when a recording is filed against a visit that is still booked', async () => {
    filed = { notes: false, recordings: true };
    renderDialog(visit());
    await waitFor(() => expect(patientPicker().hasAttribute('disabled')).toBe(true));
  });

  it('stays disabled when it could not be read whether anything is filed', async () => {
    filedError = true;
    renderDialog(visit());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(patientPicker().hasAttribute('disabled')).toBe(true);
  });

  it('is enabled for a booked visit with nothing filed against it', async () => {
    renderDialog(visit());
    await waitFor(() => expect(patientPicker().hasAttribute('disabled')).toBe(false));
    expect(screen.queryByText(/cannot be changed once the visit has started/)).toBeNull();
  });

  it('is enabled when booking a new visit', () => {
    renderDialog(null);
    expect(patientPicker().hasAttribute('disabled')).toBe(false);
  });
});

describe('cancelling', () => {
  it('asks before cancelling, and cancels only when confirmed', async () => {
    renderDialog(visit());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Appointment' }));
    expect(writes).toHaveLength(0);
    expect(screen.getByText('Cancel this appointment?')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Keep appointment' }));
    expect(writes).toHaveLength(0);
    expect(screen.queryByText('Cancel this appointment?')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel Appointment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel appointment' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ id: 'apt-1', values: { status: 'cancelled', last_event_reason: 'Cancelled' } });
    await waitFor(() => expect(onBooked).toHaveBeenCalled());
  });

  it.each(['completed', 'no-show', 'cancelled'])('is not offered for a %s visit, where it always fails', (status) => {
    renderDialog(visit({ status }));
    expect(screen.queryByRole('button', { name: 'Cancel Appointment' })).toBeNull();
  });

  it.each(['scheduled', 'confirmed', 'checked-in', 'with-provider'])('is offered for a %s visit', (status) => {
    renderDialog(visit({ status }));
    expect(screen.getByRole('button', { name: 'Cancel Appointment' })).toBeTruthy();
  });

  it('says why when the database refuses it, and brings the schedule up to date', async () => {
    writeError = { code: '23514', status: 400, message: 'That value is not allowed' };
    renderDialog(visit());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Appointment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel appointment' }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls[0]![0]).toMatch(/not allowed for a visit in this status/);
    expect(toastSuccess).not.toHaveBeenCalled();
    await waitFor(() => expect(onBooked).toHaveBeenCalled());
  });
});

describe('recording a no-show', () => {
  it('is offered for a booked visit whose start has passed, and is confirmed first', async () => {
    renderDialog(visit());
    fireEvent.click(screen.getByRole('button', { name: 'No Show' }));
    expect(writes).toHaveLength(0);
    expect(screen.getByText('Record a no-show?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Record no-show' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ id: 'apt-1', values: { status: 'no-show', last_event_reason: 'No show' } });
  });

  it('is not offered for a visit that is still ahead, or one already checked in', () => {
    renderDialog(visit({ scheduledAt: new Date('2026-09-29T20:00:00Z') }));
    expect(screen.queryByRole('button', { name: 'No Show' })).toBeNull();
    cleanup();
    renderDialog(visit({ status: 'checked-in' }));
    expect(screen.queryByRole('button', { name: 'No Show' })).toBeNull();
  });
});

describe('a refused save', () => {
  it('offers the overbook choice only for an overlap', async () => {
    writeError = { code: '23P01', status: 409, message: 'That time overlaps another active appointment' };
    renderDialog(visit());
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await screen.findByText('Scheduling conflict');
    expect(toastError.mock.calls[0]![0]).toBe('This time overlaps another appointment');
  });

  it('does not call another 409 an overlap', async () => {
    writeError = { code: '23505', status: 409, message: 'That record already exists' };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderDialog(visit());
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls[0]![0]).toBe('Failed to reschedule appointment');
    expect(screen.queryByText('Scheduling conflict')).toBeNull();
  });

  it('says a visit that moved on has moved on, and closes rather than leave a stale form open', async () => {
    writeError = { code: '55000', status: 409, message: 'That record is no longer in a state where this is allowed — reload and try again' };
    renderDialog(visit());
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls[0]![0]).toMatch(/changed elsewhere/);
    expect(screen.queryByText('Scheduling conflict')).toBeNull();
    await waitFor(() => expect(onBooked).toHaveBeenCalled());
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('a video visit', () => {
  const chooseType = async (name: string) => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Visit type' }));
    fireEvent.click(await screen.findByRole('option', { name }));
  };

  it.each(['America/Toronto', 'UTC'])('keeps only an https call link when the device uses %s', async (zone) => {
    deviceZone.mockReturnValue(zone);
    renderDialog(null);
    fireEvent.click(patientPicker());
    fireEvent.click(await screen.findByRole('option', { name: /First, Ana/ }));
    expect(screen.queryByLabelText('Call link')).toBeNull();
    await chooseType('Video visit');
    fireEvent.change(screen.getByLabelText('Call link'), { target: { value: 'http://zoom.us/j/123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Book Appointment' }));
    // A device in another timezone legitimately has a second alert. Assert
    // the validation message, not an accidental assumption of one alert.
    const validation = await screen.findByText('Paste the https link from your video platform.');
    expect(validation.closest('[role="alert"]')).not.toBeNull();
    expect(screen.queryByText('Clinic time') !== null).toBe(zone === 'UTC');
    expect(writes).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Call link'), { target: { value: ' https://zoom.us/j/123?pwd=abc ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Book Appointment' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      kind: 'insert',
      values: { appointment_type: 'telehealth', call_link: 'https://zoom.us/j/123?pwd=abc' },
    });
  });

  it('books any other visit without a link', async () => {
    renderDialog(null);
    fireEvent.click(patientPicker());
    fireEvent.click(await screen.findByRole('option', { name: /First, Ana/ }));
    await chooseType('Phone visit');
    expect(screen.queryByLabelText('Call link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Book Appointment' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.values).toMatchObject({ appointment_type: 'phone', call_link: null });
  });

  it('does not write a link it did not change, so a screen that opened the visit without it cannot erase it', async () => {
    renderDialog(visit({ appointmentType: 'telehealth', callLink: 'https://zoom.us/j/123' }));
    expect((screen.getByLabelText('Call link') as HTMLInputElement).value).toBe('https://zoom.us/j/123');
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.values).not.toHaveProperty('call_link');
    cleanup();
    writes.length = 0;
    renderDialog(visit({ appointmentType: 'telehealth' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.values).not.toHaveProperty('call_link');
  });

  it('clears the link when the visit is no longer by video', async () => {
    renderDialog(visit({ appointmentType: 'telehealth', callLink: 'https://zoom.us/j/123' }));
    await chooseType('Phone visit');
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.values).toMatchObject({ appointment_type: 'phone', call_link: null });
  });
});
