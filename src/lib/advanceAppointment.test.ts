import { describe, expect, it } from 'vitest';
import { advanceAppointment, writesToReach, type AppointmentStatusClient, type AppointmentStatusWrite } from './advanceAppointment';

describe('writes that the schedule will accept', () => {
  it('checks a booked visit in before marking it complete', () => {
    expect(writesToReach('scheduled', 'completed', 'Note approved')).toEqual([
      { status: 'checked-in', check_in_status: 'checked-in', last_event_reason: 'Checked in' },
      { status: 'completed', check_in_status: 'completed', last_event_reason: 'Note approved' },
    ]);
  });

  it('checks a booked visit in before the clinician starts it', () => {
    expect(writesToReach('confirmed', 'with-provider', 'Encounter started')).toEqual([
      { status: 'checked-in', check_in_status: 'checked-in', last_event_reason: 'Checked in' },
      { status: 'with-provider', check_in_status: 'with-provider', last_event_reason: 'Encounter started' },
    ]);
  });

  it('writes nothing when the visit is already with the clinician', () => {
    expect(writesToReach('with-provider', 'with-provider', 'Encounter started')).toEqual([]);
  });

  it('refuses to pull a checkout visit back to the clinician', () => {
    expect(writesToReach('checkout', 'with-provider', 'Encounter started')).toBeNull();
  });
});

describe('advanceAppointment', () => {
  function client(status: string | null, failOn?: string): { api: AppointmentStatusClient; writes: AppointmentStatusWrite[] } {
    const writes: AppointmentStatusWrite[] = [];
    let current = status;
    const api: AppointmentStatusClient = {
      async read() {
        return { status: current, error: null };
      },
      async write(_id, values) {
        if (values.status === failOn) return { error: { code: '23514', message: 'invalid appointment status transition' } };
        writes.push(values);
        current = values.status;
        return { error: null };
      },
    };
    return { api, writes };
  }

  it('stops after a refused step and does not pretend the visit finished', async () => {
    const { api, writes } = client('scheduled', 'completed');
    const result = await advanceAppointment(api, 'appt-1', 'completed', 'Note approved');
    expect(result).toMatchObject({ ok: false, reason: 'refused', error: { code: '23514' } });
    expect(writes).toEqual([
      { status: 'checked-in', check_in_status: 'checked-in', last_event_reason: 'Checked in' },
    ]);
  });

  it('reports a visit that cannot be read', async () => {
    const api: AppointmentStatusClient = {
      async read() {
        return { status: null, error: { message: 'down' } };
      },
      async write() {
        throw new Error('should not write');
      },
    };
    expect(await advanceAppointment(api, 'appt-1', 'completed', 'Note approved')).toEqual({
      ok: false,
      reason: 'unread',
      error: { message: 'down' },
    });
  });

  it('leaves a cancelled visit unchanged', async () => {
    const { api, writes } = client('cancelled');
    expect(await advanceAppointment(api, 'appt-1', 'completed', 'Note approved')).toEqual({ ok: false, reason: 'impossible' });
    expect(writes).toEqual([]);
  });
});
