import { useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

export type AuditAction = 'create' | 'update' | 'delete' | 'view' | 'export' | 'disclose';

/**
 * Actions now recorded authoritatively by database triggers
 * (audit_phi_change) on every PHI table. Logging these from the client as
 * well would duplicate every row and, because the client only fires where a
 * component remembers to call it, the duplicates would be inconsistent.
 */
const SERVER_LOGGED_ACTIONS: ReadonlySet<AuditAction> = new Set(['create', 'update', 'delete']);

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

  /**
   * Records an access or disclosure. Returns whether it was recorded.
   *
   * The return value matters for `export` and `disclose`: those are PHI
   * leaving, and a caller that cannot record the disclosure should not proceed
   * as though it had. `server/src/ai/routes.ts` already takes that position —
   * it refuses to transmit to the model when the disclosure write fails — and
   * this is the same rule on the client side of the same obligation.
   *
   * `view` callers may reasonably ignore it: blocking a clinician from reading
   * a chart because an audit row would not write trades a real clinical harm
   * for a record-keeping one.
   */
  const logAction = useCallback(async (entry: AuditLogEntry): Promise<boolean> => {
    if (!user) return false;

    // Writes are covered by database triggers regardless of how the write
    // arrived, so existing call sites for them become no-ops rather than
    // needing to be removed one by one. Reads are still logged here:
    // PostgreSQL cannot trigger on SELECT, so this remains best-effort and
    // is not a complete record of access — see the audit notes in the repo.
    if (SERVER_LOGGED_ACTIONS.has(entry.action)) return true;

    // The try/catch this replaces caught nothing. The client returns { error }
    // rather than throwing for a refused or invalid write, so a policy denial
    // or a constraint violation fell straight through the catch and the
    // console.error never ran. For the two actions that reach here that was the
    // whole audit trail failing in silence.
    const { error } = await supabase.from('audit_logs').insert([{
      physician_id: user.id,
      actor_id: user.id,
      action: entry.action,
      table_name: entry.tableName,
      record_id: entry.recordId,
      patient_id: entry.patientId,
      patient_name: entry.patientName,
      old_values: entry.oldValues as any,
      new_values: entry.newValues as any,
    }]);

    if (error) {
      console.error('Failed to log audit action:', entry.action, entry.tableName, error);
      return false;
    }
    return true;
  }, [user]);

  return { logAction };
}
