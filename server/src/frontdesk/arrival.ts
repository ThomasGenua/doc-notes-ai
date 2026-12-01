import type { Express } from 'express';
import { z } from 'zod';
import { adminPool } from '../db.js';
import { limiter } from '../middleware.js';
import { invitationAction } from '../clinical/connected/invitations.js';
import { arrivalFor } from './arrival-rule.js';
import { FrontDeskRefusal } from './access.js';

/**
 * An office staff member's way in: where the account starts (arrival-rule.ts),
 * and the invitation that makes it office staff, answered at the front desk.
 *
 * Only an office staff invitation is answered here. A clinician's invitation
 * is still reviewed on the dashboard. Both go through the same database
 * function (practice_invitation_change), which checks the verified address,
 * the expiry and the inviter, and never replaces a membership.
 */

interface OpenInvitationRow {
  id: string;
  role: string;
  practice_name: string;
  sender_email: string;
  expires_at: Date;
}

/** Invitations to this account's verified address that it could accept now, newest first. */
async function openInvitations(userId: string): Promise<OpenInvitationRow[]> {
  const { rows } = await adminPool.query<OpenInvitationRow>(
    `SELECT i.id, i.role, p.name AS practice_name, sender.email AS sender_email, i.expires_at
       FROM public.users me
       JOIN public.practice_invitations i ON i.recipient_email = lower(me.email)
       JOIN public.practices p ON p.id = i.practice_id
       JOIN public.users sender ON sender.id = i.invited_by
      WHERE me.id = $1 AND me.email_confirmed_at IS NOT NULL
        AND i.state = 'pending' AND i.expires_at > now()
        AND NOT EXISTS (SELECT 1 FROM public.practice_members m WHERE m.practice_id = i.practice_id AND m.user_id = me.id)
        AND EXISTS (SELECT 1 FROM public.practice_members m
                     WHERE m.practice_id = i.practice_id AND m.user_id = i.invited_by AND m.is_active
                       AND (m.role = 'owner' OR (m.role = 'admin' AND i.role <> 'admin')))
      ORDER BY i.created_at DESC, i.id
      LIMIT 20`,
    [userId],
  );
  return rows;
}

interface FactsRow {
  setup_completed: boolean;
  clinician_roles: number;
  staff_roles: number;
  former_staff_roles: number;
  owns_records: boolean;
}

async function accountFacts(userId: string): Promise<FactsRow> {
  const { rows } = await adminPool.query<FactsRow>(
    `SELECT COALESCE((SELECT o.completed #>> '{scribe_v1,status}' = 'completed'
                        FROM public.onboarding_progress o WHERE o.user_id = $1), false) AS setup_completed,
            (SELECT count(*) FROM public.practice_members m
              WHERE m.user_id = $1 AND m.is_active AND m.role IN ('owner', 'admin', 'provider'))::int AS clinician_roles,
            (SELECT count(*) FROM public.practice_members m
              WHERE m.user_id = $1 AND m.is_active AND m.role = 'staff')::int AS staff_roles,
            (SELECT count(*) FROM public.practice_members m
              WHERE m.user_id = $1 AND NOT m.is_active AND m.role = 'staff')::int AS former_staff_roles,
            (EXISTS (SELECT 1 FROM public.patients WHERE physician_id = $1)
              OR EXISTS (SELECT 1 FROM public.patient_notes WHERE physician_id = $1)) AS owns_records`,
    [userId],
  );
  return rows[0] ?? { setup_completed: false, clinician_roles: 0, staff_roles: 0, former_staff_roles: 0, owns_records: false };
}

const INVITATION_NOT_FOUND = new FrontDeskRefusal(404, 'invitation_not_found', 'This invitation is not for this account. Sign in with the email address it was sent to.');
const NOT_STAFF_INVITATION = new FrontDeskRefusal(409, 'not_staff_invitation', 'This invitation is for a clinician. Open it from the dashboard.');

/** What the database function refuses, said so the person can act on it. */
function invitationRefusal(error: unknown): FrontDeskRefusal | null {
  const { message, code } = error as { message?: string; code?: string };
  if (message === 'invitation no longer pending') {
    return new FrontDeskRefusal(409, 'invitation_closed', 'This invitation has expired, was withdrawn or was already answered. Ask the clinic for a new one.');
  }
  if (message === 'inviter no longer authorized') {
    return new FrontDeskRefusal(409, 'invitation_closed', 'The person who invited you can no longer add staff to this clinic. Ask the clinic for a new invitation.');
  }
  if (message === 'membership already exists') {
    return new FrontDeskRefusal(409, 'already_member', 'This account is already a member of that clinic.');
  }
  if (code === '42501') return INVITATION_NOT_FOUND;
  return null;
}

export function arrivalRoutes(app: Express): void {
  /**
   * Where this account starts, and the office staff invitations waiting for it.
   * Asked by the app for an account that has not finished the clinician setup.
   */
  app.get('/front-desk/account', limiter(120, 60_000), async (req, res) => {
    const [facts, invitations] = await Promise.all([accountFacts(req.actor.userId), openInvitations(req.actor.userId)]);
    const staff = invitations.filter((row) => row.role === 'staff');
    res.set('Cache-Control', 'no-store').json({
      arrival: arrivalFor({
        setupCompleted: facts.setup_completed,
        clinicianRoles: facts.clinician_roles,
        ownsRecords: facts.owns_records,
        staffRoles: facts.staff_roles,
        formerStaffRoles: facts.former_staff_roles,
        staffInvitations: staff.length,
        otherInvitations: invitations.length - staff.length,
      }),
      invitations: staff.map((row) => ({
        id: row.id,
        practiceName: row.practice_name,
        senderEmail: row.sender_email,
        expiresAt: row.expires_at.toISOString(),
      })),
    });
  });

  /** Accepts or declines an office staff invitation made out to this account's verified address. */
  app.post('/front-desk/invitations/:id/:answer', limiter(20, 60_000), async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const answer = z.enum(['accept', 'decline']).parse(req.params.answer);
    const { rows } = await adminPool.query<{ role: string }>(
      `SELECT i.role
         FROM public.users me
         JOIN public.practice_invitations i ON i.recipient_email = lower(me.email)
        WHERE me.id = $1 AND me.email_confirmed_at IS NOT NULL AND i.id = $2`,
      [req.actor.userId, id],
    );
    if (!rows[0]) throw INVITATION_NOT_FOUND;
    if (rows[0].role !== 'staff') throw NOT_STAFF_INVITATION;
    const answered = await invitationAction(req.actor, answer, { id, confirmed: true })
      .catch((error: unknown) => { throw invitationRefusal(error) ?? error; }) as { state?: unknown };
    res.json({ id, state: typeof answered.state === 'string' ? answered.state : answer === 'accept' ? 'accepted' : 'declined' });
  });
}
