import { uuid } from '../instructions/shared.js';

export class ReconciliationError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

export function reconciliationInput(body: Record<string, unknown>) {
  if (Object.keys(body).some(key => !['patientId', 'requestId', 'version', 'medications', 'reviewed'].includes(key))
    || !uuid(body.patientId) || !uuid(body.requestId) || body.reviewed !== true
    || typeof body.version !== 'string' || !/^[a-f0-9]{64}$/.test(body.version)
    || !Array.isArray(body.medications) || body.medications.length > 100
    || !body.medications.every(value => typeof value === 'string' && value.trim().length > 0 && value.length <= 500
      && !Array.from(value).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))) {
    throw new ReconciliationError(400, 'reconciliation_invalid');
  }
  // Preserve clinician-entered text exactly, including dose, route and frequency.
  return { patientId: body.patientId as string, requestId: body.requestId as string,
    version: body.version as string, medications: body.medications as string[] };
}

