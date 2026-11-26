import type { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { authenticate, limiter } from '../middleware.js';
import { withActor, type Executor } from '../db.js';
import {
  COVERAGE_ROLES,
  validateCoverageWindow,
  type CoverageRole,
} from '../authz/coverage-rules.js';

/**
 * /practice/coverage-grants — the operator-facing half of timed chart
 * coverage.
 *
 * Only a practice owner or administrator may read or change grants, only for
 * that practice, and only for a patient whose owner is an active member of it.
 * The grant itself is a row in chart_coverage_grants, which is not reachable
 * through /data; these three routes are the whole surface.
 *
 * A grant is never edited or extended. DELETE is a soft revoke: revoked_at is
 * set once and the row stays as the record of who had access to which chart
 * and for how long.
 */

const uuid = z.string().uuid();
const isoDateTime = z.string().datetime({ offset: true });

const createGrant = z.object({
  practiceId: uuid,
  patientId: uuid,
  granteeUserId: uuid,
  role: z.enum(COVERAGE_ROLES),
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  reason: z.string(),
});

interface GrantRow {
  id: string;
  practice_id: string;
  patient_id: string;
  grantee_user_id: string;
  granted_by_user_id: string;
  role: CoverageRole;
  starts_at: Date;
  ends_at: Date;
  revoked_at: Date | null;
  reason: string;
  created_at: Date;
}

const grantOut = (row: GrantRow) => ({
  id: row.id,
  practiceId: row.practice_id,
  patientId: row.patient_id,
  granteeUserId: row.grantee_user_id,
  grantedByUserId: row.granted_by_user_id,
  role: row.role,
  startsAt: row.starts_at.toISOString(),
  endsAt: row.ends_at.toISOString(),
  revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
  reason: row.reason,
  createdAt: row.created_at.toISOString(),
});

const GRANT_COLUMNS = `id, practice_id, patient_id, grantee_user_id, granted_by_user_id,
  role, starts_at, ends_at, revoked_at, reason, created_at`;

class CoverageRefusal extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

async function isPracticeAdmin(tx: Executor, practiceId: string, userId: string): Promise<boolean> {
  const { rows } = await tx.query(
    `SELECT 1 FROM public.practice_members
      WHERE practice_id = $1 AND user_id = $2
        AND role IN ('owner', 'admin') AND is_active`,
    [practiceId, userId],
  );
  return rows.length > 0;
}

/**
 * The patient must belong to a physician who is an active member of this
 * practice. Otherwise a practice could grant cover on a chart it does not own.
 */
async function patientOwnerInPractice(tx: Executor, practiceId: string, patientId: string): Promise<boolean> {
  const { rows } = await tx.query(
    `SELECT 1
       FROM public.patients p
       JOIN public.practice_members pm
         ON pm.user_id = p.physician_id
        AND pm.practice_id = $1
        AND pm.is_active
      WHERE p.id = $2 AND p.archived_at IS NULL`,
    [practiceId, patientId],
  );
  return rows.length > 0;
}

async function activePracticeMember(tx: Executor, practiceId: string, userId: string): Promise<boolean> {
  const { rows } = await tx.query(
    'SELECT 1 FROM public.practice_members WHERE practice_id = $1 AND user_id = $2 AND is_active',
    [practiceId, userId],
  );
  return rows.length > 0;
}

function queryText(request: Request, key: string): string | undefined {
  const value = request.query[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function coverageGrantRoutes(app: Express): void {
  app.use('/practice/coverage-grants', authenticate);
  const reads = limiter(60, 60_000);
  const writes = limiter(30, 60_000);

  /** The practice's grants, optionally for one patient. */
  app.get('/practice/coverage-grants', reads, async (request, response) => {
    const practiceId = uuid.safeParse(queryText(request, 'practiceId'));
    if (!practiceId.success) throw new CoverageRefusal(400, 'invalid_request', 'Choose a practice.');
    const patientId = queryText(request, 'patientId');
    if (patientId !== undefined && !uuid.safeParse(patientId).success) {
      throw new CoverageRefusal(400, 'invalid_request', 'That patient is not a valid id.');
    }

    const grants = await withActor(request.actor, async (tx) => {
      if (!(await isPracticeAdmin(tx, practiceId.data, request.actor.userId))) {
        throw new CoverageRefusal(403, 'not_practice_admin', 'Only the practice owner or an administrator can see coverage grants.');
      }
      const { rows } = await tx.query<GrantRow>(
        `SELECT ${GRANT_COLUMNS}
           FROM public.chart_coverage_grants
          WHERE practice_id = $1
            AND ($2::uuid IS NULL OR patient_id = $2)
          ORDER BY created_at DESC, id
          LIMIT 200`,
        [practiceId.data, patientId ?? null],
      );
      return rows;
    });

    response.set('Cache-Control', 'no-store').json({ grants: grants.map(grantOut) });
  });

  /** Grants one account a timed window on one patient's chart. */
  app.post('/practice/coverage-grants', writes, async (request, response) => {
    const parsed = createGrant.safeParse(request.body);
    if (!parsed.success) {
      throw new CoverageRefusal(400, 'invalid_request', 'That request could not be read. Check the patient, the colleague, the dates and the reason.');
    }
    const input = parsed.data;
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);

    const grant = await withActor(request.actor, async (tx) => {
      if (!(await isPracticeAdmin(tx, input.practiceId, request.actor.userId))) {
        throw new CoverageRefusal(403, 'not_practice_admin', 'Only the practice owner or an administrator can grant chart coverage.');
      }

      const problem = validateCoverageWindow({ startsAt, endsAt, reason: input.reason });
      if (problem) throw new CoverageRefusal(400, 'invalid_window', problem);
      // The database refuses this too (chart_coverage_grants_not_self); saying so
      // here gives the administrator a reason instead of a constraint violation.
      if (input.granteeUserId === request.actor.userId) {
        throw new CoverageRefusal(400, 'self_grant', 'You cannot grant yourself cover on a patient’s chart.');
      }

      if (!(await patientOwnerInPractice(tx, input.practiceId, input.patientId))) {
        throw new CoverageRefusal(404, 'patient_not_in_practice', 'That patient is not on a clinician’s list in this practice.');
      }
      if (!(await activePracticeMember(tx, input.practiceId, input.granteeUserId))) {
        throw new CoverageRefusal(404, 'grantee_not_in_practice', 'That account is not an active member of this practice.');
      }

      // A second window that overlaps an existing one would make "which grant
      // let them in" ambiguous in a privacy review. Refuse it instead.
      const overlap = await tx.query(
        `SELECT 1 FROM public.chart_coverage_grants
          WHERE patient_id = $1 AND grantee_user_id = $2
            AND revoked_at IS NULL
            AND starts_at < $4 AND ends_at > $3
          LIMIT 1`,
        [input.patientId, input.granteeUserId, startsAt.toISOString(), endsAt.toISOString()],
      );
      if (overlap.rows.length > 0) {
        throw new CoverageRefusal(409, 'overlapping_grant', 'That account already has cover for this chart in that window.');
      }

      const { rows } = await tx.query<GrantRow>(
        `INSERT INTO public.chart_coverage_grants
           (practice_id, patient_id, grantee_user_id, granted_by_user_id, role, starts_at, ends_at, reason)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, $8)
         RETURNING ${GRANT_COLUMNS}`,
        [
          input.practiceId,
          input.patientId,
          input.granteeUserId,
          request.actor.userId,
          input.role,
          startsAt.toISOString(),
          endsAt.toISOString(),
          input.reason.trim(),
        ],
      );
      return rows[0]!;
    });

    response.status(201).set('Cache-Control', 'no-store').json({ grant: grantOut(grant) });
  });

  /** Revokes a grant now. Access is denied from the next check onward. */
  app.delete('/practice/coverage-grants/:id', writes, async (request, response) => {
    const id = uuid.safeParse(request.params.id);
    if (!id.success) throw new CoverageRefusal(400, 'invalid_request', 'That grant is not a valid id.');

    const grant = await withActor(request.actor, async (tx) => {
      const current = (await tx.query<GrantRow>(
        `SELECT ${GRANT_COLUMNS} FROM public.chart_coverage_grants WHERE id = $1`,
        [id.data],
      )).rows[0];
      if (!current) throw new CoverageRefusal(404, 'grant_not_found', 'That coverage grant does not exist.');
      if (!(await isPracticeAdmin(tx, current.practice_id, request.actor.userId))) {
        throw new CoverageRefusal(403, 'not_practice_admin', 'Only the practice owner or an administrator can revoke chart coverage.');
      }
      if (current.revoked_at) return current;

      const { rows } = await tx.query<GrantRow>(
        `UPDATE public.chart_coverage_grants
            SET revoked_at = now()
          WHERE id = $1 AND revoked_at IS NULL
          RETURNING ${GRANT_COLUMNS}`,
        [id.data],
      );
      if (rows[0]) return rows[0];
      const fresh = await tx.query<GrantRow>(
        `SELECT ${GRANT_COLUMNS} FROM public.chart_coverage_grants WHERE id = $1`,
        [id.data],
      );
      return fresh.rows[0] ?? current;
    });

    response.set('Cache-Control', 'no-store').json({ grant: grantOut(grant) });
  });

  app.use('/practice/coverage-grants', answerRefusals);
}

function answerRefusals(error: unknown, _request: Request, response: Response, next: NextFunction): void {
  if (error instanceof CoverageRefusal) {
    response.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  next(error);
}
