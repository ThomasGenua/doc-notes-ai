import type { PoolClient } from 'pg';
import { adminPool } from '../db.js';

type Executor = Pick<PoolClient, 'query'>;
type SafeValue = string | number | boolean | null;

const FORBIDDEN_DETAIL_KEY = /password|secret|token|credential|transcript|clinical|note|patient|demographic|appointment/i;

export function safeAuditDetail(detail: Record<string, unknown>): Record<string, SafeValue> {
  const safe: Record<string, SafeValue> = {};
  for (const [key, value] of Object.entries(detail)) {
    if (FORBIDDEN_DETAIL_KEY.test(key)) continue;
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      safe[key] = value;
    }
  }
  return safe;
}

export async function recordPlatformAudit(input: {
  actorUserId?: string | null;
  eventType: string;
  targetType: string;
  targetId?: string | null;
  practiceId?: string | null;
  outcome: 'success' | 'failure';
  detail?: Record<string, unknown>;
  tx?: Executor;
}): Promise<void> {
  const executor = input.tx ?? adminPool;
  await executor.query(
    `INSERT INTO public.platform_audit_events
       (actor_user_id, event_type, target_type, target_id, practice_id, outcome, detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [
      input.actorUserId ?? null,
      input.eventType,
      input.targetType,
      input.targetId ?? null,
      input.practiceId ?? null,
      input.outcome,
      JSON.stringify(safeAuditDetail(input.detail ?? {})),
    ],
  );
}

