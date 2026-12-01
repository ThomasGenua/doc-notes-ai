import type { Express } from 'express';
import { z } from 'zod';
import { adminPool, type Executor } from '../db.js';
import { config } from '../config.js';
import { limiter } from '../middleware.js';
import { FrontDeskRefusal, frontDeskTransaction } from './access.js';
import { staffSeatState, type StaffSeatState } from './seat-rule.js';

/**
 * A practice's office staff, for its owner and admins: who they are, which of
 * them the seats cover, and taking one off the front desk when they leave.
 *
 * A departure is recorded as it is for every membership, `is_active = false`,
 * so what the person booked and changed stays attributed to them in each
 * clinician's audit log. Their front desk goes on the next request: every
 * front desk route reads the membership from the database, and a write takes
 * it again under a lock (confirmFrontDesk).
 *
 * An invitation never reactivates a membership (practice_invitation_change),
 * so somebody who comes back is restored here, and joins the back of the line
 * for a seat: restoring must not take the seat of whoever holds it now.
 *
 * Only office staff rows are touched. A clinician's membership carries their
 * charts and their plan seat, and is not this card's to change.
 */

const uuid = z.string().uuid();

export const NOT_MANAGER = new FrontDeskRefusal(404, 'practice_not_managed', 'You do not manage the office staff of that clinic.');
const NOT_STAFF_MEMBER = new FrontDeskRefusal(404, 'staff_member_not_found', 'That person is not office staff in this clinic.');

/** The account's own membership, as an owner or admin of the practice; FOR SHARE inside a write. */
async function confirmManager(executor: Executor, userId: string, practiceId: string, lock = false): Promise<void> {
  const { rows } = await executor.query(
    `SELECT 1 FROM public.practice_members
      WHERE practice_id = $1 AND user_id = $2 AND is_active AND role IN ('owner', 'admin')${lock ? ' FOR SHARE' : ''}`,
    [practiceId, userId],
  );
  if (!rows[0]) throw NOT_MANAGER;
}

export interface StaffRosterEntry {
  userId: string;
  name: string;
  email: string;
  active: boolean;
  joinedAt: string;
  /** Whether the seats cover this member, in the order they joined. Null for former staff. */
  seat: { state: StaffSeatState; covered: boolean } | null;
}

interface RosterRow {
  user_id: string;
  name: string;
  email: string;
  is_active: boolean;
  joined_at: Date;
  seat_number: number | null;
}

/** Every office staff member of the practice, current first in the order they joined (the order of the seats), then former. */
export async function staffRoster(practiceId: string, executor: Executor = adminPool, now: Date = new Date()): Promise<StaffRosterEntry[]> {
  const [members, subscription] = await Promise.all([
    executor.query<RosterRow>(
      `SELECT m.user_id, m.is_active, m.joined_at, u.email,
              COALESCE(NULLIF(btrim(prof.full_name), ''), NULLIF(btrim(u.user_metadata->>'full_name'), ''), u.email) AS name,
              (CASE WHEN m.is_active THEN row_number() OVER (PARTITION BY m.is_active ORDER BY m.joined_at, m.user_id) END)::int AS seat_number
         FROM public.practice_members m
         JOIN public.users u ON u.id = m.user_id
         LEFT JOIN public.profiles prof ON prof.user_id = m.user_id
        WHERE m.practice_id = $1 AND m.role = 'staff'
        ORDER BY m.is_active DESC, m.joined_at, m.user_id
        LIMIT 200`,
      [practiceId],
    ),
    executor.query<{ status: string; seats: number; current_period_start: Date | null }>(
      'SELECT status, seats, current_period_start FROM public.practice_staff_subscriptions WHERE practice_id = $1',
      [practiceId],
    ),
  ]);
  const plan = subscription.rows[0];
  return members.rows.map((row) => {
    const decided = row.is_active
      ? staffSeatState({
        subscription: plan ? { status: plan.status, seats: plan.seats, currentPeriodStart: plan.current_period_start } : null,
        seatNumber: row.seat_number ?? 0,
        pastDueGraceDays: config.BILLING_PAST_DUE_GRACE_DAYS,
        now,
      })
      : null;
    return {
      userId: row.user_id,
      name: row.name,
      email: row.email,
      active: row.is_active,
      joinedAt: row.joined_at.toISOString(),
      seat: decided ? { state: decided.state, covered: decided.covered } : null,
    };
  });
}

export function staffRosterRoutes(app: Express): void {
  app.get('/front-desk/staff', limiter(120, 60_000), async (req, res) => {
    const practiceId = uuid.parse(req.query.practiceId);
    await confirmManager(adminPool, req.actor.userId, practiceId);
    res.set('Cache-Control', 'no-store').json({ staff: await staffRoster(practiceId) });
  });

  /** Takes a staff member off the front desk (`active: false`), or restores them. */
  app.patch('/front-desk/staff/:userId', limiter(30, 60_000), async (req, res) => {
    const userId = uuid.parse(req.params.userId);
    const input = z.object({ practiceId: uuid, active: z.boolean() }).strict().parse(req.body);
    const actor = req.actor.userId;
    // The staff member's own audit trail and the claims the membership guards
    // read (guard_practice_role_change) both name the owner or admin acting.
    await frontDeskTransaction(actor, async (tx) => {
      await confirmManager(tx, actor, input.practiceId, true);
      const { rows } = await tx.query<{ id: string; role: string; is_active: boolean }>(
        'SELECT id, role, is_active FROM public.practice_members WHERE practice_id = $1 AND user_id = $2 FOR UPDATE',
        [input.practiceId, userId],
      );
      const member = rows[0];
      if (!member || member.role !== 'staff') throw NOT_STAFF_MEMBER;
      if (member.is_active === input.active) return;
      await tx.query(
        `UPDATE public.practice_members
            SET is_active = $2, updated_at = now(), joined_at = CASE WHEN $2 THEN now() ELSE joined_at END
          WHERE id = $1`,
        [member.id, input.active],
      );
      await tx.query(
        `INSERT INTO public.audit_logs (physician_id, actor_id, action, table_name, record_id, new_values)
         VALUES ($1, $1, 'update', 'practice_members', $2, $3::jsonb)`,
        [actor, member.id, JSON.stringify({ practice_id: input.practiceId, user_id: userId, role: 'staff', active: input.active })],
      );
    });
    res.json({ staff: await staffRoster(input.practiceId) });
  });
}
