import { useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

export type AuditAction = 'create' | 'update' | 'delete' | 'view' | 'export';

export interface AuditLogEntry {
  action: AuditAction;
  tableName: string;
  recordId?: string;
  patientId?: string;
  patientName?: string;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
}

export function useAuditLog() {
  const { user } = useAuth();

  const logAction = useCallback(async (entry: AuditLogEntry) => {
    if (!user) return;

    try {
      await supabase.from('audit_logs').insert([{
        physician_id: user.id,
        action: entry.action,
        table_name: entry.tableName,
        record_id: entry.recordId,
        patient_id: entry.patientId,
        patient_name: entry.patientName,
        old_values: entry.oldValues as any,
        new_values: entry.newValues as any,
      }]);
    } catch (error) {
      console.error('Failed to log audit action:', error);
    }
  }, [user]);

  return { logAction };
}
