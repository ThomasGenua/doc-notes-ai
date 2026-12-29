import type { Executor } from '../db.js';
import { staffMemberships } from './access.js';

// This is a shared, practice-wide callback list. Assignment never grants chart access.
export async function routeDeskWork(tx: Executor, practice: string, actor: string) {
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['desk:' + practice]);
  const eligible: string[] = [];
  const staff = await tx.query<{ user_id: string }>(
    `SELECT m.user_id FROM public.practice_members m
 JOIN public.users u ON u.id=m.user_id AND u.is_active
 WHERE m.practice_id=$1 AND m.is_active AND m.role='staff' ORDER BY m.joined_at,m.user_id LIMIT 30`,
    [practice],
  );
  for (const { user_id } of staff.rows) {
    if (
      (await staffMemberships(user_id, tx)).some(
        (m) => m.practiceId === practice && m.covered && !m.twoFactorMissing,
      )
    )
      eligible.push(user_id);
  }
  if (!eligible.length) return;
  const loads = await tx.query<{ assigned_to: string; total: number }>(
    `SELECT assigned_to,count(*)::int AS total FROM private.desk_requests
 WHERE practice_id=$1 AND handled_at IS NULL GROUP BY assigned_to`,
    [practice],
  );
  const people = eligible.map((id) => ({
    id,
    load: loads.rows.find((r) => r.assigned_to === id)?.total ?? 0,
  }));
  const pending = await tx.query<{ id: string }>(
    `SELECT id FROM private.desk_requests
 WHERE practice_id=$1 AND handled_at IS NULL AND (assigned_to IS NULL OR assigned_to<>ALL($2::uuid[]))
 ORDER BY created_at,id LIMIT 100 FOR UPDATE`,
    [practice, eligible],
  );
  for (const { id } of pending.rows) {
    const next = people.reduce((a, b) => (b.load < a.load ? b : a));
    await tx.query(
      'UPDATE private.desk_requests SET assigned_to=$1,assigned_at=now() WHERE id=$2 AND practice_id=$3',
      [next.id, id, practice],
    );
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values)
 VALUES($1,$1,'update','desk_requests',$2,jsonb_build_object('assigned_to',$3::uuid))`,
      [actor, id, next.id],
    );
    next.load++;
  }
}
