import { adminPool, type Executor } from '../db.js';
import { config } from '../config.js';
import { staffSeatState, type StaffSeatState } from './seat-rule.js';

/**
 * Who may use the front desk, and for whose schedule.
 *
 * Two things have to be true, and both are read from the database on every
 * request, never from a token:
 *
 *   * the account is an active staff member of the practice and its office
 *     staff seat is covered (seat-rule.ts), and has two-factor on where the
 *     practice requires it (practice_front_desk_policy);
 *   * the clinician whose record is touched is an active clinician of the same
 *     practice and has allowed the front desk (practice_front_desk_access).
 *
 * The front desk works on rows that row-level security keeps to their own
 * clinician, so its writes run on the admin connection (frontDeskTransaction),
 * and confirmFrontDesk() takes both decisions again inside that transaction,
 * with the rows they rest on locked, before anything is written.
 */

export interface StaffMembership {
  practiceId: string;
  practiceName: string;
  country?: string;
  state: StaffSeatState;
  covered: boolean;
  /**
   * The practice requires two-factor authentication at its front desk and this
   * account has not turned it on. The seat stays theirs; the front desk refuses
   * them until they do (TWO_FACTOR_REQUIRED).
   */
  twoFactorMissing: boolean;
}

interface MembershipRow {
  practice_id: string;
  country: string;
  name: string;
  status: string | null;
  seats: number | null;
  current_period_start: Date | null;
  seat_number: number | null;
  two_factor_missing: boolean;
}

/** The practices this account works in as office staff, each with whether its seat is covered. */
export async function staffMemberships(userId: string, executor: Executor = adminPool, now: Date = new Date()): Promise<StaffMembership[]> {
  const { rows } = await executor.query<MembershipRow>(
    `SELECT me.practice_id, p.name, p.country, ss.status, ss.seats, ss.current_period_start,
            (SELECT r.seat FROM (
               SELECT o.user_id, row_number() OVER (ORDER BY o.joined_at, o.user_id) AS seat
                 FROM public.practice_members o
                WHERE o.practice_id = me.practice_id AND o.is_active AND o.role = 'staff'
             ) r WHERE r.user_id = me.user_id)::int AS seat_number,
            (COALESCE(pol.require_two_factor, false) AND NOT COALESCE(prof.two_factor_enabled, false)) AS two_factor_missing
       FROM public.practice_members me
       JOIN public.practices p ON p.id = me.practice_id
       LEFT JOIN public.practice_staff_subscriptions ss ON ss.practice_id = me.practice_id
       LEFT JOIN public.practice_front_desk_policy pol ON pol.practice_id = me.practice_id
       LEFT JOIN public.profiles prof ON prof.user_id = me.user_id
      WHERE me.user_id = $1 AND me.is_active AND me.role = 'staff'
      ORDER BY p.name, p.id
      LIMIT 20`,
    [userId],
  );
  return rows.map((row) => {
    const decided = staffSeatState({
      subscription: row.status && row.seats ? { status: row.status, seats: row.seats, currentPeriodStart: row.current_period_start } : null,
      seatNumber: row.seat_number ?? 0,
      pastDueGraceDays: config.BILLING_PAST_DUE_GRACE_DAYS,
      now,
    });
    return {
      practiceId: row.practice_id,
      practiceName: row.name,
      ...(row.country === 'US' ? { country: 'US' } : {}),
      state: decided.state,
      covered: decided.covered,
      twoFactorMissing: row.two_factor_missing === true,
    };
  });
}

export interface FrontDeskClinician {
  id: string;
  name: string;
}

/** An active clinician of practice $1 who has allowed its front desk. */
const ALLOWED_CLINICIAN = `
  SELECT m.user_id AS id,
         COALESCE(NULLIF(btrim(prof.full_name), ''), NULLIF(btrim(u.user_metadata->>'full_name'), ''), u.email) AS name
    FROM public.practice_members m
    JOIN public.practice_front_desk_access a ON a.practice_id = m.practice_id AND a.physician_id = m.user_id
    JOIN public.users u ON u.id = m.user_id AND u.is_active
    LEFT JOIN public.profiles prof ON prof.user_id = m.user_id
   WHERE m.practice_id = $1 AND m.is_active AND m.role IN ('owner', 'admin', 'provider')`;

/** The clinicians of a practice who have allowed its front desk, by name. As many as a clinic plan has seats. */
export async function allowedClinicians(practiceId: string, executor: Executor = adminPool): Promise<FrontDeskClinician[]> {
  const { rows } = await executor.query<FrontDeskClinician>(`${ALLOWED_CLINICIAN} ORDER BY 2, 1 LIMIT 500`, [practiceId]);
  return rows;
}

/**
 * One of them, or null when that clinician has not allowed it. Asked for
 * directly: looked up in the list above, a clinician past the end of it was
 * refused at every booking.
 */
export async function allowedClinician(practiceId: string, clinicianId: string, executor: Executor = adminPool): Promise<FrontDeskClinician | null> {
  const { rows } = await executor.query<FrontDeskClinician>(`${ALLOWED_CLINICIAN} AND m.user_id = $2`, [practiceId, clinicianId]);
  return rows[0] ?? null;
}

/**
 * A transaction on the admin connection, with the staff member as the actor
 * the audit triggers record (audit_phi_change files each change under the
 * clinician whose row it is, with this account as the one who made it).
 *
 * It does not pass through row-level security, which admits only a chart's own
 * clinician. So every statement inside names the clinician it may touch, and
 * confirmFrontDesk() is called first.
 */
export async function frontDeskTransaction<T>(staffUserId: string, fn: (tx: Executor) => Promise<T>): Promise<T> {
  const client = await adminPool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', ['app.clinic_time_zone', config.CLINIC_TIME_ZONE]);
    await client.query('SELECT set_config($1, $2, true)', [
      'request.jwt.claims',
      JSON.stringify({ sub: staffUserId, role: 'authenticated' }),
    ]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export class FrontDeskRefusal extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export const NOT_STAFF = new FrontDeskRefusal(403, 'not_practice_staff', 'The front desk is for a clinic’s office staff. This account is not office staff in a practice.');
export const NO_SEAT = new FrontDeskRefusal(402, 'staff_seat_required', 'Your clinic has not added an office staff seat for you yet. Ask the practice owner to add one.');
export const NOT_SHARED = new FrontDeskRefusal(404, 'clinician_not_shared', 'That clinician’s schedule is not open to the front desk.');
export const TWO_FACTOR_REQUIRED = new FrontDeskRefusal(403, 'two_factor_required', 'This clinic requires two-factor authentication at its front desk. Turn it on in Account security first.');

/** The practice a request is for: the one named, or the first, and only one where the account is staff. */
export function chooseMembership(memberships: StaffMembership[], practiceId: string | undefined): StaffMembership {
  if (memberships.length === 0) throw NOT_STAFF;
  const chosen = practiceId ? memberships.find((m) => m.practiceId === practiceId) : memberships[0];
  if (!chosen) throw NOT_STAFF;
  return chosen;
}

/**
 * Inside a front desk transaction, before a write: locks the memberships, the
 * clinician's permission, the staff subscription and the clinic's two-factor
 * rule, then decides again. A member removed, a permission withdrawn, a seat
 * cancelled or two-factor required while the request was on its way is
 * refused, not raced.
 */
export async function confirmFrontDesk(tx: Executor, staffUserId: string, practiceId: string, clinicianId: string): Promise<StaffMembership> {
  await tx.query(
    `SELECT 1 FROM public.practice_members
      WHERE practice_id = $1 AND user_id = ANY($2::uuid[])
      ORDER BY user_id FOR SHARE`,
    [practiceId, [staffUserId, clinicianId]],
  );
  await tx.query('SELECT 1 FROM public.practice_staff_subscriptions WHERE practice_id = $1 FOR SHARE', [practiceId]);
  await tx.query('SELECT 1 FROM public.practice_front_desk_policy WHERE practice_id = $1 FOR SHARE', [practiceId]);
  await tx.query(
    'SELECT 1 FROM public.practice_front_desk_access WHERE practice_id = $1 AND physician_id = $2 FOR SHARE',
    [practiceId, clinicianId],
  );
  const membership = chooseMembership(await staffMemberships(staffUserId, tx), practiceId);
  if (!membership.covered) throw NO_SEAT;
  if (membership.twoFactorMissing) throw TWO_FACTOR_REQUIRED;
  if (!(await allowedClinician(practiceId, clinicianId, tx))) throw NOT_SHARED;
  return membership;
}
