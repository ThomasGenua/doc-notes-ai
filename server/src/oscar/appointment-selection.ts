import { z } from 'zod';
import { decryptOscarCredential, encryptOscarCredential } from './credentials.js';
import { OscarProtocolError } from './oauth1.js';

const selection = z.object({
  version: z.literal(1),
  integrationId: z.string().uuid(),
  providerConnectionId: z.string().uuid(),
  userId: z.string().uuid(),
  appointmentReference: z.string().min(1).max(200),
  demographicReference: z.string().min(1).max(200),
  patientLabel: z.string().min(1).max(240),
  startsAt: z.string().min(1).max(100),
  expiresAt: z.number().int().positive(),
});

export type OscarAppointmentSelection = z.infer<typeof selection>;

export function createAppointmentSelection(
  input: Omit<OscarAppointmentSelection, 'version' | 'expiresAt'>,
  now = Date.now(),
): string {
  const value: OscarAppointmentSelection = {
    version: 1,
    ...input,
    expiresAt: now + 15 * 60_000,
  };
  return encryptOscarCredential(
    JSON.stringify(value),
    purpose(input.integrationId, input.userId),
  );
}

export function readAppointmentSelection(input: {
  token: string;
  integrationId: string;
  providerConnectionId: string;
  userId: string;
  now?: number;
}): OscarAppointmentSelection {
  try {
    const parsed = selection.parse(JSON.parse(decryptOscarCredential(
      input.token,
      purpose(input.integrationId, input.userId),
    )));
    if (
      parsed.integrationId !== input.integrationId
      || parsed.providerConnectionId !== input.providerConnectionId
      || parsed.userId !== input.userId
      || parsed.expiresAt <= (input.now ?? Date.now())
    ) {
      throw new Error('selection mismatch or expiry');
    }
    return parsed;
  } catch {
    throw new OscarProtocolError(
      'This OSCAR appointment selection is invalid or has expired. Reload the schedule and try again.',
      'invalid_appointment_selection',
      400,
    );
  }
}

function purpose(integrationId: string, userId: string): string {
  return `appointment-selection:${integrationId}:${userId}`;
}

