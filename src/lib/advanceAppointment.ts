/**
 * Move a visit along the statuses the database accepts.
 *
 * Approving a note used to write `completed` in one step. A visit that was
 * still booked cannot make that jump, so the note saved and the day list
 * kept offering Start visit. Each write here is one allowed step.
 */
import { supabase } from '@/integrations/supabase/client';
import { appointmentStatusPath } from './appointmentStatus';

export interface AppointmentStatusWrite {
  status: string;
  check_in_status: string;
  last_event_reason: string;
}

export interface AppointmentStatusClient {
  read(id: string): Promise<{ status: string | null; error: { message?: string; code?: string } | null }>;
  write(id: string, values: AppointmentStatusWrite): Promise<{ error: { message?: string; code?: string } | null }>;
}

export type AdvanceResult =
  | { ok: true; changed: boolean }
  | { ok: false; reason: 'unread' | 'impossible' | 'refused'; error?: { message?: string; code?: string } };

function interimReason(status: string): string {
  if (status === 'checked-in') return 'Checked in';
  if (status === 'with-provider') return 'Encounter started';
  return `Status changed to ${status}`;
}

/** The writes that take `from` to `to`, or null when that cannot be done. */
export function writesToReach(from: string, to: string, targetReason: string): AppointmentStatusWrite[] | null {
  const path = appointmentStatusPath(from, to);
  if (!path) return null;
  return path.map((status) => ({
    status,
    check_in_status: status,
    last_event_reason: status === to ? targetReason : interimReason(status),
  }));
}

export async function advanceAppointment(
  client: AppointmentStatusClient,
  id: string,
  to: string,
  targetReason: string,
): Promise<AdvanceResult> {
  const read = await client.read(id);
  if (read.error || !read.status) return { ok: false, reason: 'unread', error: read.error ?? undefined };
  const writes = writesToReach(read.status, to, targetReason);
  if (!writes) return { ok: false, reason: 'impossible' };
  for (const values of writes) {
    const result = await client.write(id, values);
    if (result.error) return { ok: false, reason: 'refused', error: result.error };
  }
  return { ok: true, changed: writes.length > 0 };
}

export function supabaseAppointmentStatusClient(): AppointmentStatusClient {
  return {
    async read(id) {
      const { data, error } = await supabase.from('appointments').select('status').eq('id', id).maybeSingle();
      if (error) return { status: null, error: { message: error.message, code: error.code } };
      const status = data && typeof data.status === 'string' ? data.status : null;
      return { status, error: null };
    },
    async write(id, values) {
      const { error } = await supabase.from('appointments').update(values).eq('id', id);
      if (!error) return { error: null };
      return { error: { message: error.message, code: error.code } };
    },
  };
}
