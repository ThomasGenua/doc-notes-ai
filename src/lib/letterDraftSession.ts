/** Keeps one mutation id for one payload so a lost response can be retried. */
export interface DraftAttempt { mutationId: string; payloadKey: string; }

export function nextDraftAttempt(previous: DraftAttempt | null, payloadKey: string, newId: () => string = () => crypto.randomUUID()): DraftAttempt {
  if (previous && previous.payloadKey === payloadKey) return previous;
  return { mutationId: newId(), payloadKey };
}

export function sameChart(requestedPatientId: string, currentPatientId: string): boolean {
  return requestedPatientId === currentPatientId;
}
