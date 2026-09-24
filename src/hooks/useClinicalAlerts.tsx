import { useEffect, useState, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

export type AlertType = 'drug-allergy' | 'abnormal-vital' | 'overdue-immunization' | 'lab-abnormal';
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

export function useClinicalAlerts(patientId?: string) {
  const { user } = useAuth();
  const [alerts, setAlerts] = useState<ClinicalAlert[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchAlerts = useCallback(async () => {
    if (!user) return;
    setLoading(true);

    let query = supabase
      .from('clinical_alerts')
      .select('*')
      .eq('physician_id', user.id)
      .eq('is_dismissed', false)
      .order('created_at', { ascending: false });

    if (patientId) {
      query = query.eq('patient_id', patientId);
    }

    const { data, error } = await query.limit(50);

    if (error) {
      console.error('Error fetching clinical alerts:', error);
    } else if (data) {
      setAlerts(data.map(alert => ({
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
      })));
    }

    setLoading(false);
  }, [user, patientId]);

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

    const { data: abnormalVitals } = await supabase
      .from('vitals')
      .select('*')
      .eq('physician_id', user.id)
      .or('blood_pressure_systolic.gt.140,blood_pressure_diastolic.gt.90,heart_rate.gt.100,oxygen_saturation.lt.95')
      .order('recorded_at', { ascending: false })
      .limit(10);

    const today = new Date().toISOString().split('T')[0];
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
    const readings = [...(abnormalVitals ?? []), ...(overdueImms ?? []), ...(abnormalLabs ?? [])].map((r) => r.id);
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

    for (const vital of abnormalVitals || []) {
      if (raise('abnormal-vital', vital)) {
        let description = '';
        if (vital.blood_pressure_systolic > 140 || vital.blood_pressure_diastolic > 90) {
          description = `Blood pressure: ${vital.blood_pressure_systolic}/${vital.blood_pressure_diastolic} mmHg`;
        } else if (vital.heart_rate > 100) {
          description = `Heart rate: ${vital.heart_rate} bpm`;
        } else if (vital.oxygen_saturation < 95) {
          description = `SpO2: ${vital.oxygen_saturation}%`;
        }

        // fire-and-forget: derived from the vitals table; a lost row is recreated on the next check.
        await supabase.from('clinical_alerts').insert({
          physician_id: user.id,
          patient_id: vital.patient_id,
          patient_name: vital.patient_name,
          alert_type: 'abnormal-vital',
          severity: vital.oxygen_saturation && vital.oxygen_saturation < 90 ? 'critical' : 'warning',
          title: 'Abnormal Vital Signs',
          description,
          source_id: vital.id,
        });
      }
    }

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
    // fire-and-forget: dismissed optimistically; a failed dismissal brings the alert back next load, the safe direction.
    await supabase
      .from('clinical_alerts')
      .update({ is_dismissed: true, dismissed_at: new Date().toISOString() })
      .eq('id', alertId);
    
    setAlerts(prev => prev.filter(a => a.id !== alertId));
  }, []);

  useEffect(() => {
    fetchAlerts();
  }, [fetchAlerts]);

  return {
    alerts,
    loading,
    fetchAlerts,
    generateAlerts,
    dismissAlert,
    criticalCount: alerts.filter(a => a.severity === 'critical').length,
    warningCount: alerts.filter(a => a.severity === 'warning').length,
  };
}
