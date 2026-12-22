import { useEffect, useState, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { abnormalReadingFilter } from '@/lib/vitalThresholds';
import { planVitalAlerts, type AlertCandidate, type ExistingVitalAlert } from '@/lib/vitalAlerts';
import { clinicToday } from '@/lib/clinicTime';
import { toCalendarDate } from '@/lib/calendarDate';

/** 'patient-screening' is raised by the database when a patient answers a questionnaire on the portal. */
export type AlertType = 'drug-allergy' | 'abnormal-vital' | 'overdue-immunization' | 'lab-abnormal' | 'patient-screening';
export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface ClinicalAlert {
  id: string;
  patientId?: string;
  patientName?: string;
  alertType: AlertType;
  severity: AlertSeverity;
  title: string;
  description?: string;
  isDismissed: boolean;
  dismissedAt?: Date;
  createdAt: Date;
}

const severityRank = (severity: string): number => (severity === 'critical' ? 0 : severity === 'warning' ? 1 : 2);

/** Most severe first, newest first within a severity. */
export function sortAlerts<T extends { severity: string; createdAt: Date }>(alerts: readonly T[]): T[] {
  return [...alerts].sort(
    (a, b) => severityRank(a.severity) - severityRank(b.severity) || b.createdAt.getTime() - a.createdAt.getTime(),
  );
}

/** How many alerts are read. Critical ones are read first, so a long tail of warnings cannot push one out. */
const ALERT_LIMIT = 50;

export interface ClinicalAlertsState {
  alerts: ClinicalAlert[];
  loading: boolean;
  /** True when the alerts could not be read: an empty list then means "unknown", not "none". */
  loadFailed: boolean;
  fetchAlerts: () => Promise<void>;
  generateAlerts: () => Promise<void>;
  dismissAlert: (alertId: string) => Promise<void>;
  criticalCount: number;
  warningCount: number;
}

/**
 * `enabled: false` reads nothing. A screen that already holds the alerts —
 * the chart's tab badge and its list — passes them down instead of each asking
 * again and drifting apart when one is dismissed.
 */
export function useClinicalAlerts(patientId?: string, options: { enabled?: boolean } = {}): ClinicalAlertsState {
  const enabled = options.enabled ?? true;
  const { user } = useAuth();
  const [alerts, setAlerts] = useState<ClinicalAlert[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [loadFailed, setLoadFailed] = useState(false);

  const fetchAlerts = useCallback(async () => {
    if (!user || !enabled) return;
    setLoading(true);

    const open = () => {
      let query = supabase
        .from('clinical_alerts')
        .select('*')
        .eq('physician_id', user.id)
        .eq('is_dismissed', false);
      if (patientId) query = query.eq('patient_id', patientId);
      return query;
    };

    // Critical alerts first, on their own query: the newest fifty of everything
    // would let a run of routine warnings push an unacknowledged critical one
    // off the list.
    const critical = await open().eq('severity', 'critical').order('created_at', { ascending: false }).limit(ALERT_LIMIT);
    const rest = await open().neq('severity', 'critical').order('created_at', { ascending: false }).limit(ALERT_LIMIT);

    if (critical.error || rest.error) {
      console.error('Error fetching clinical alerts:', critical.error ?? rest.error);
      setLoadFailed(true);
    } else {
      setLoadFailed(false);
      const rows = [...(critical.data ?? []), ...(rest.data ?? [])];
      setAlerts(
        sortAlerts(
          rows.map((alert) => ({
            id: alert.id,
            patientId: alert.patient_id || undefined,
            patientName: alert.patient_name || undefined,
            alertType: alert.alert_type as AlertType,
            severity: alert.severity as AlertSeverity,
            title: alert.title,
            description: alert.description || undefined,
            isDismissed: alert.is_dismissed,
            dismissedAt: alert.dismissed_at ? new Date(alert.dismissed_at) : undefined,
            createdAt: new Date(alert.created_at),
          })),
        ).slice(0, ALERT_LIMIT),
      );
    }

    setLoading(false);
  }, [user, patientId, enabled]);

  const generateAlerts = useCallback(async () => {
    if (!user) return;

    // What is already open, read from the table rather than from `alerts`. The
    // widget runs this on mount, before the first fetch has filled `alerts`,
    // so that list was always empty here and every dashboard visit inserted
    // another copy of every alert. `claim` also stops several abnormal rows for
    // one patient producing several alerts in a single pass.
    const { data: open, error: openError } = await supabase
      .from('clinical_alerts')
      .select('alert_type, patient_id')
      .eq('physician_id', user.id)
      .eq('is_dismissed', false);
    if (openError) return;
    const claimed = new Set((open ?? []).map((a) => `${a.alert_type}:${a.patient_id}`));
    const claim = (type: AlertType, forPatient: string | null) => {
      const key = `${type}:${forPatient}`;
      if (!forPatient || claimed.has(key)) return false;
      claimed.add(key);
      return true;
    };

    await raiseVitalSignAlerts(user.id);

    const today = toCalendarDate(clinicToday());
    const { data: overdueImms } = await supabase
      .from('immunizations')
      .select('*')
      .eq('physician_id', user.id)
      .lt('next_dose_due', today)
      .order('next_dose_due', { ascending: true })
      .limit(10);

    const { data: abnormalLabs } = await supabase
      .from('lab_results')
      .select('*')
      .eq('physician_id', user.id)
      .eq('is_abnormal', true)
      .order('test_date', { ascending: false })
      .limit(10);

    // Readings that have had an alert, open or dismissed. A dismissal stands
    // for that reading; only a new abnormal reading raises the alert again.
    const readings = [...(overdueImms ?? []), ...(abnormalLabs ?? [])].map((r) => r.id);
    const alerted = new Set<string>();
    if (readings.length > 0) {
      const { data: earlier, error: earlierError } = await supabase
        .from('clinical_alerts')
        .select('alert_type, source_id')
        .eq('physician_id', user.id)
        .in('source_id', readings);
      if (earlierError) return;
      for (const a of earlier ?? []) alerted.add(`${a.alert_type}:${a.source_id}`);
    }
    const raise = (type: AlertType, reading: { id: string; patient_id: string | null }) =>
      !alerted.has(`${type}:${reading.id}`) && claim(type, reading.patient_id);

    for (const imm of overdueImms || []) {
      if (raise('overdue-immunization', imm)) {
        // fire-and-forget: derived from immunizations; a lost row is recreated on the next check.
        await supabase.from('clinical_alerts').insert({
          physician_id: user.id,
          patient_id: imm.patient_id,
          patient_name: imm.patient_name,
          alert_type: 'overdue-immunization',
          severity: 'warning',
          title: 'Overdue Immunization',
          description: `${imm.vaccine_name} was due on ${imm.next_dose_due}`,
          source_id: imm.id,
        });
      }
    }

    for (const lab of abnormalLabs || []) {
      if (raise('lab-abnormal', lab)) {
        // fire-and-forget: derived from lab results; a lost row is recreated on the next check.
        await supabase.from('clinical_alerts').insert({
          physician_id: user.id,
          patient_id: lab.patient_id,
          patient_name: lab.patient_name,
          alert_type: 'lab-abnormal',
          severity: 'warning',
          title: 'Abnormal Lab Result',
          description: `${lab.test_name}: ${lab.value} ${lab.unit || ''} (Ref: ${lab.reference_range || 'N/A'})`,
          source_id: lab.id,
        });
      }
    }

    await fetchAlerts();
  }, [user, fetchAlerts]);

  const dismissAlert = useCallback(async (alertId: string) => {
    const { error } = await supabase
      .from('clinical_alerts')
      .update({ is_dismissed: true, dismissed_at: new Date().toISOString() })
      .eq('id', alertId);
    // A failed dismissal leaves the alert on screen: it is still open, and
    // hiding it would say otherwise until the next load brought it back.
    if (error) {
      console.error('Error dismissing clinical alert:', error);
      return;
    }
    setAlerts(prev => prev.filter(a => a.id !== alertId));
  }, []);

  useEffect(() => {
    if (enabled) void fetchAlerts();
  }, [fetchAlerts, enabled]);

  return {
    alerts,
    loading,
    loadFailed,
    fetchAlerts,
    generateAlerts,
    dismissAlert,
    criticalCount: alerts.filter(a => a.severity === 'critical').length,
    warningCount: alerts.filter(a => a.severity === 'warning').length,
  };
}

/**
 * Raises, or updates, the open vital-sign alert for recent abnormal readings.
 * What counts as abnormal, and what wins when there are several, lives in
 * vitalThresholds.ts and vitalAlerts.ts; this only reads and writes.
 */
async function raiseVitalSignAlerts(physicianId: string): Promise<void> {
  const { data: rows, error } = await supabase
    .from('vitals')
    .select('*')
    .eq('physician_id', physicianId)
    // The same ranges the list and the form use, so nothing they flag is missed here.
    .or(abnormalReadingFilter())
    .order('created_at', { ascending: false })
    .limit(50);
  if (error || !rows || rows.length === 0) return;

  const candidates = rows as unknown as AlertCandidate[];
  const ids = candidates.map((r) => r.id);
  const patientIds = [...new Set(candidates.map((r) => r.patient_id).filter((p): p is string => Boolean(p)))];

  // A reading that has been corrected is not a reading to alert about.
  const { data: corrections, error: correctionError } = await supabase
    .from('vitals')
    .select('supersedes_id')
    .in('supersedes_id', ids);
  if (correctionError) return;
  const supersededIds = new Set((corrections ?? []).map((c) => c.supersedes_id as string));

  const { data: existingRows, error: existingError } = await supabase
    .from('clinical_alerts')
    .select('id, patient_id, source_id, severity, is_dismissed')
    .eq('physician_id', physicianId)
    .eq('alert_type', 'abnormal-vital')
    .in('patient_id', patientIds);
  if (existingError) return;
  const existing = (existingRows ?? []) as unknown as ExistingVitalAlert[];

  const sourceIds = [...new Set(existing.map((a) => a.source_id).filter((s): s is string => Boolean(s)))];
  const sourceEnteredAt = new Map<string, number>();
  if (sourceIds.length > 0) {
    const { data: sources, error: sourceError } = await supabase.from('vitals').select('id, created_at').in('id', sourceIds);
    if (sourceError) return;
    for (const s of sources ?? []) sourceEnteredAt.set(s.id, new Date(s.created_at as string).getTime());
  }

  for (const step of planVitalAlerts({ candidates, supersededIds, existing, sourceEnteredAt })) {
    if (step.kind === 'insert') {
      const { error: insertError } = await supabase.from('clinical_alerts').insert({
        physician_id: physicianId,
        patient_id: step.patientId,
        patient_name: step.patientName,
        alert_type: 'abnormal-vital',
        severity: step.text.severity,
        title: step.text.title,
        description: step.text.description,
        source_id: step.sourceId,
      });
      // Derived from the vitals table: a lost row is recreated on the next check.
      if (insertError) console.error('Error raising vital-sign alert:', insertError);
    } else {
      const { error: updateError } = await supabase
        .from('clinical_alerts')
        .update({
          severity: step.text.severity,
          title: step.text.title,
          description: step.text.description,
          source_id: step.sourceId,
        })
        .eq('id', step.alertId);
      if (updateError) console.error('Error updating vital-sign alert:', updateError);
    }
  }
}
