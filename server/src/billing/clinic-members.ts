import type { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { reauthRefusal } from '../account/reauth.js';
import { config } from '../config.js';
import { adminPool, type Executor } from '../db.js';
import { sendAccountMail } from '../email/mailer.js';
import { frontDeskTransaction } from '../frontdesk/access.js';
import { authenticate, limiter } from '../middleware.js';

/**
 * A clinic's clinicians, for its owner and admins: who they are, which of them
 * the clinic plan covers, taking one out when they leave, and handing the
 * clinic to one of them.
 *
 * A clinician who has left went on holding a seat the clinic paid for, ahead
 * of whoever came after them, and an owner had no way to stop being one.
 *
 * A departure is recorded as it is for every membership, `is_active = false`
 * (frontdesk/staff-roster.ts does the same for office staff). Their account,
 * charts and notes are their own and are not touched. They lose the clinic's
 * plan, and the clinic's front desk loses their schedule. An invitation never
 * reactivates a membership, so somebody who comes back is restored here, at the
 * back of the line for a seat.
 *
 * Who may change whom is what the database itself enforces for signed-in
 * accounts (guard_practice_role_change, migration 0052): nobody removes an
 * owner, and an admin changes neither another admin nor themself.
 */

const uuid = z.string().uuid();

class ClinicRefusal extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}
const NOT_MANAGER = new ClinicRefusal(404, 'practice_not_managed', 'You do not manage that clinic.');
const NOT_OWNER = new ClinicRefusal(403, 'not_practice_owner', 'Only the clinic’s owner can hand it over.');
const NOT_CLINICIAN = new ClinicRefusal(404, 'clinician_not_found', 'That person is not a clinician in this clinic.');
const NOT_YOURS = new ClinicRefusal(403, 'member_not_changeable', 'Only the clinic’s owner can change that member, and nobody can remove the owner.');

type ManagerRole = 'owner' | 'admin';

/** The account's own role, as an owner or admin of the clinic; FOR SHARE inside a write. */
async function managerRole(executor: Executor, userId: string, practiceId: string, lock = false): Promise<ManagerRole> {
  const { rows } = await executor.query<{ role: ManagerRole }>(
    `SELECT role FROM public.practice_members
      WHERE practice_id = $1 AND user_id = $2 AND is_active AND role IN ('owner', 'admin')${lock ? ' FOR SHARE' : ''}`,
    [practiceId, userId],
  );
  if (!rows[0]) throw NOT_MANAGER;
  return rows[0].role;
}

const mayChange = (role: ManagerRole, member: string) => member === 'provider' || (role === 'owner' && member === 'admin');

export interface ClinicianEntry {
  userId: string;
  name: string;
  email: string;
  role: 'owner' | 'admin' | 'provider';
  /** False once they have left the clinic. */
  active: boolean;
  joinedAt: string;
  /** Whether the clinic plan's seats reach them. Null when no plan is running, and for somebody who has left. */
  covered: boolean | null;
  /** Whether the person asking may remove or restore them. */
  changeable: boolean;
}

/** The clinic's clinicians in the order the seats cover them (CLINIC_SEAT_JOIN in access.ts), then those who have left. */
export async function clinicianRoster(practiceId: string, role: ManagerRole, executor: Executor = adminPool): Promise<ClinicianEntry[]> {
  const [members, plans] = await Promise.all([
    executor.query<{ user_id: string; role: ClinicianEntry['role']; is_active: boolean; joined_at: Date; email: string; name: string; seat_number: number | null }>(
      `SELECT m.user_id, m.role, m.is_active, m.joined_at, u.email,
              COALESCE(NULLIF(btrim(prof.full_name), ''), NULLIF(btrim(u.user_metadata->>'full_name'), ''), u.email) AS name,
              (CASE WHEN m.is_active THEN row_number() OVER (PARTITION BY m.is_active ORDER BY (m.role = 'owner') DESC, m.joined_at, m.user_id) END)::int AS seat_number
         FROM public.practice_members m
         JOIN public.users u ON u.id = m.user_id
         LEFT JOIN public.profiles prof ON prof.user_id = m.user_id
        WHERE m.practice_id = $1 AND m.role <> 'staff'
        ORDER BY m.is_active DESC, (m.role = 'owner') DESC, m.joined_at, m.user_id
        LIMIT 500`,
      [practiceId],
    ),
    executor.query<{ seats: number }>(
      `SELECT seats FROM public.practice_subscriptions WHERE practice_id = $1 AND status IN ('active', 'past_due')`,
      [practiceId],
    ),
  ]);
  const seats = plans.rows[0]?.seats ?? null;
  return members.rows.map((row) => ({
    userId: row.user_id,
    name: row.name,
    email: row.email,
    role: row.role,
    active: row.is_active,
    joinedAt: row.joined_at.toISOString(),
    covered: seats !== null && row.seat_number !== null ? row.seat_number <= seats : null,
    changeable: mayChange(role, row.role),
  }));
}

/**
 * Makes `to` the owner, and `from` an administrator, in one step: a clinic
 * never has two owners or none.
 *
 * As the server and not as the account. The database lets no signed-in account
 * make an owner, so that an invited admin cannot make themself one; the owner
 * giving it away, having proved who they are, is the case it leaves to the
 * server. The creator's own claim to the clinic goes with it: whoever created a
 * practice can read it whether or not they are still in it.
 */
async function handOver(from: string, to: string, practiceId: string): Promise<{ email: string }> {
  const client = await adminPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('request.jwt.claims', '{}', true)");
    const { rows } = await client.query<{ id: string; user_id: string; role: string; is_active: boolean; account_active: boolean; email: string }>(
      `SELECT m.id, m.user_id, m.role, m.is_active, u.is_active AS account_active, u.email
         FROM public.practice_members m JOIN public.users u ON u.id = m.user_id
        WHERE m.practice_id = $1 AND m.user_id = ANY($2::uuid[])
        ORDER BY m.user_id FOR UPDATE OF m`,
      [practiceId, [from, to]],
    );
    const owner = rows.find((row) => row.user_id === from);
    const next = rows.find((row) => row.user_id === to);
    if (!owner?.is_active || owner.role !== 'owner') throw NOT_OWNER;
    if (!next?.is_active || !next.account_active || (next.role !== 'admin' && next.role !== 'provider')) throw NOT_CLINICIAN;
    await client.query(`UPDATE public.practice_members SET role = 'admin', updated_at = now() WHERE id = $1`, [owner.id]);
    await client.query(`UPDATE public.practice_members SET role = 'owner', updated_at = now() WHERE id = $1`, [next.id]);
    await client.query('UPDATE public.practices SET created_by = $2 WHERE id = $1 AND created_by = $3', [practiceId, to, from]);
    // In both their audit logs: one gave it, the other has it.
    for (const whose of [from, to]) {
      await client.query(
        `INSERT INTO public.audit_logs (physician_id, actor_id, action, table_name, record_id, new_values)
         VALUES ($1, $2, 'update', 'practice_members', $3, $4::jsonb)`,
        [whose, from, next.id, JSON.stringify({ practice_id: practiceId, owner: to, previous_owner: from })],
      );
    }
    await client.query('COMMIT');
    return { email: next.email };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function clinicMemberRoutes(app: Express): void {
  app.use('/billing/clinic/clinicians', authenticate);

  app.get('/billing/clinic/clinicians', limiter(120, 60_000), async (req, res) => {
    const practiceId = uuid.parse(req.query.practiceId);
    const role = await managerRole(adminPool, req.actor.userId, practiceId);
    res.set('Cache-Control', 'no-store').json({ clinicians: await clinicianRoster(practiceId, role) });
  });

  /** Takes a clinician out of the clinic (`active: false`), or restores them. */
  app.patch('/billing/clinic/clinicians/:userId', limiter(30, 60_000), async (req, res) => {
    const userId = uuid.parse(req.params.userId);
    const input = z.object({ practiceId: uuid, active: z.boolean() }).strict().parse(req.body);
    const actor = req.actor.userId;
    const role = await frontDeskTransaction(actor, async (tx) => {
      const own = await managerRole(tx, actor, input.practiceId, true);
      const { rows } = await tx.query<{ id: string; role: string; is_active: boolean }>(
        'SELECT id, role, is_active FROM public.practice_members WHERE practice_id = $1 AND user_id = $2 FOR UPDATE',
        [input.practiceId, userId],
      );
      const member = rows[0];
      if (!member || member.role === 'staff') throw NOT_CLINICIAN;
      if (!mayChange(own, member.role)) throw NOT_YOURS;
      if (member.is_active === input.active) return own;
      await tx.query(
        `UPDATE public.practice_members
            SET is_active = $2, updated_at = now(), joined_at = CASE WHEN $2 THEN now() ELSE joined_at END
          WHERE id = $1`,
        [member.id, input.active],
      );
      // Opening their schedule to the front desk was a decision about this
      // clinic. If they come back, it is theirs to make again.
      if (!input.active) {
        await tx.query('DELETE FROM public.practice_front_desk_access WHERE practice_id = $1 AND physician_id = $2', [input.practiceId, userId]);
      }
      await tx.query(
        `INSERT INTO public.audit_logs (physician_id, actor_id, action, table_name, record_id, new_values)
         VALUES ($1, $1, 'update', 'practice_members', $2, $3::jsonb)`,
        [actor, member.id, JSON.stringify({ practice_id: input.practiceId, user_id: userId, role: member.role, active: input.active })],
      );
      return own;
    });
    res.json({ clinicians: await clinicianRoster(input.practiceId, role) });
  });

  /**
   * Makes a clinician of the clinic its owner. The present owner only, who
   * proves who they are again: it cannot be taken back without the new owner.
   * As few attempts an hour as deleting an account, for the same reason: the
   * password is checked outside the sign-in lockout.
   */
  app.post('/billing/clinic/clinicians/:userId/owner', limiter(config.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR, 60 * 60_000), async (req, res) => {
    const to = uuid.parse(req.params.userId);
    const input = z.object({ practiceId: uuid, password: z.string().max(512).optional(), code: z.string().max(64).optional() }).strict().parse(req.body);
    const from = req.actor.userId;
    if ((await managerRole(adminPool, from, input.practiceId)) !== 'owner') throw NOT_OWNER;
    const refusal = await reauthRefusal(from, input.password || null, input.code || null);
    if (refusal) {
      req.log.warn({ userId: from, reason: refusal.reason }, 'clinic handover: refused');
      return void res.status(refusal.status).json({ error: refusal.error, code: refusal.reason });
    }
    const { email } = await handOver(from, to, input.practiceId);
    // It has happened whether or not this arrives: the Subscription screen says it too.
    await sendAccountMail(email, { kind: 'clinicOwner' })
      .catch((err: unknown) => req.log.error({ err, practiceId: input.practiceId }, 'clinic handover: the new owner could not be told by email'));
    res.json({ clinicians: await clinicianRoster(input.practiceId, 'admin') });
  });

  app.use('/billing/clinic/clinicians', (error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof ClinicRefusal) return void res.status(error.status).json({ error: error.message, code: error.code });
    if (error instanceof z.ZodError) return void res.status(400).json({ error: 'That request could not be read.', code: 'invalid_request' });
    next(error);
  });
}
