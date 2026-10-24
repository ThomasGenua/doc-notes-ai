import { assessVitals, readingFromRow, type VitalConcern, type VitalReading, type VitalRow, type VitalSeverity } from './vitalThresholds';

/**
 * The text and the decisions for abnormal-vital clinical alerts.
 *
 * Text is stored on the alert row, in English, like the other generated alert
 * kinds; it names the value or values that set the severity so a clinician
 * reading "Critical" knows which number made it so. It used to name the first
 * abnormal value it found, so a critical oxygen saturation could sit under a
 * description of a heart rate.
 */
export interface AlertText {
  severity: Exclude<VitalSeverity, 'normal'>;
  title: string;
  description: string;
}

interface Item {
  severity: 'warning' | 'critical';
  text: string;
}

function items(reading: VitalReading, concerns: VitalConcern[]): Item[] {
  const out: Item[] = [];
  const bp = concerns.filter((c) => c.key === 'systolic' || c.key === 'diastolic');
  if (bp.length > 0) {
    const lead = bp.find((c) => c.key === 'systolic') ?? bp[0]!;
    out.push({
      severity: bp.some((c) => c.severity === 'critical') ? 'critical' : 'warning',
      text: `Blood pressure ${reading.systolic ?? '?'}/${reading.diastolic ?? '?'} mmHg (${lead.direction})`,
    });
  }
  for (const c of concerns) {
    if (c.key === 'systolic' || c.key === 'diastolic') continue;
    const text =
      c.key === 'heartRate' ? `Heart rate ${c.value} bpm`
      : c.key === 'temperature' ? `Temperature ${c.value} °C`
      : c.key === 'oxygenSaturation' ? `SpO2 ${c.value}%`
      : `Respiratory rate ${c.value}/min`;
    out.push({ severity: c.severity, text: `${text} (${c.direction})` });
  }
  return out;
}

/** Null when the reading has nothing outside the ranges. */
export function alertTextFor(reading: VitalReading): AlertText | null {
  const { severity, concerns } = assessVitals(reading);
  if (severity === 'normal') return null;
  const all = items(reading, concerns);
  const critical = all.filter((i) => i.severity === 'critical').map((i) => i.text);
  const other = all.filter((i) => i.severity !== 'critical').map((i) => i.text);
  const description =
    critical.length > 0
      ? `Critical: ${critical.join('; ')}.${other.length > 0 ? ` Also outside the usual range: ${other.join('; ')}.` : ''}`
      : `Outside the usual range: ${other.join('; ')}.`;
  return {
    severity,
    title: severity === 'critical' ? 'Critical Vital Signs' : 'Abnormal Vital Signs',
    description,
  };
}

const rank = (severity: string): number => (severity === 'critical' ? 2 : severity === 'warning' ? 1 : 0);

export interface AlertCandidate extends VitalRow {
  id: string;
  patient_id: string | null;
  patient_name: string;
  /** When the reading was entered — the order in which clinicians learn of them, whatever time they were measured. */
  created_at: string;
}

export interface ExistingVitalAlert {
  id: string;
  patient_id: string | null;
  source_id: string | null;
  severity: string;
  is_dismissed: boolean;
}

export type PlannedVitalAlert =
  | { kind: 'insert'; patientId: string; patientName: string; sourceId: string; text: AlertText }
  | { kind: 'update'; alertId: string; sourceId: string; text: AlertText };

/**
 * Which alerts to raise or update, from recent readings and the alerts that
 * already exist for those patients.
 *
 *   - A corrected reading (something supersedes it) raises nothing.
 *   - A reading that has had an alert, open or dismissed, raises nothing
 *     again: a dismissal stands for that reading.
 *   - A reading entered before one that has already had an alert raises
 *     nothing either; it is history, and would otherwise come back the moment
 *     the newer alert was dismissed.
 *   - A patient has one open vital-sign alert. A newer reading of the same or
 *     worse severity, or any worse one, updates it in place to that reading.
 *     A newer but milder reading does not downgrade a critical alert nobody
 *     has acknowledged.
 *   - No open alert: the worst, then newest, eligible reading raises one.
 *
 * `sourceEnteredAt` maps a reading id to when it was entered, for the readings
 * the existing alerts point at.
 */
export function planVitalAlerts(input: {
  candidates: readonly AlertCandidate[];
  supersededIds: ReadonlySet<string>;
  existing: readonly ExistingVitalAlert[];
  sourceEnteredAt: ReadonlyMap<string, number>;
}): PlannedVitalAlert[] {
  const byPatient = new Map<string, AlertCandidate[]>();
  for (const c of input.candidates) {
    if (!c.patient_id || input.supersededIds.has(c.id)) continue;
    byPatient.set(c.patient_id, [...(byPatient.get(c.patient_id) ?? []), c]);
  }

  const plan: PlannedVitalAlert[] = [];
  for (const [patientId, readings] of byPatient) {
    const alerts = input.existing.filter((a) => a.patient_id === patientId);
    const alerted = new Set(alerts.map((a) => a.source_id).filter((s): s is string => Boolean(s)));
    const newestAlertedAt = Math.max(-Infinity, ...[...alerted].map((id) => input.sourceEnteredAt.get(id) ?? -Infinity));
    const open = alerts.find((a) => !a.is_dismissed);

    const eligible = readings
      .filter((r) => !alerted.has(r.id) && new Date(r.created_at).getTime() > newestAlertedAt)
      .map((r) => ({ r, text: alertTextFor(readingFromRow(r)) }))
      .filter((x): x is { r: AlertCandidate; text: AlertText } => x.text !== null)
      .sort((a, b) => rank(b.text.severity) - rank(a.text.severity) || new Date(b.r.created_at).getTime() - new Date(a.r.created_at).getTime());
    const best = eligible[0];
    if (!best) continue;

    if (!open) {
      plan.push({ kind: 'insert', patientId, patientName: best.r.patient_name, sourceId: best.r.id, text: best.text });
      continue;
    }

    const openEnteredAt = open.source_id ? (input.sourceEnteredAt.get(open.source_id) ?? -Infinity) : -Infinity;
    const worse = rank(best.text.severity) > rank(open.severity);
    const sameButNewer =
      rank(best.text.severity) === rank(open.severity) && new Date(best.r.created_at).getTime() > openEnteredAt;
    if (worse || sameButNewer) plan.push({ kind: 'update', alertId: open.id, sourceId: best.r.id, text: best.text });
  }
  return plan;
}
