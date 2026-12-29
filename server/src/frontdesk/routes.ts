import type { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { adminPool, type Executor } from '../db.js';
import { config } from '../config.js';
import { authenticate, limiter } from '../middleware.js';
import {cancellationAction} from './cancellations.js';
import { staffCheckoutAvailable } from '../billing/stripe.js';
import { bookingJoin, bookingState, noDirective } from '../clinical/connected/visit-booking.js';
import {latestCallbackJoin} from '../clinical/connected/booking-callback-data.js';
import {deskCallbacks} from './callbacks.js';
import {clinicDial,clinicDialRoutes} from './clinic-dial.js';
import { deliveryQueue, reportDelivery } from './delivery-handoffs.js';
import { arrivalRoutes } from './arrival.js';
import { receptionRoutes } from './reception.js';
import { staffRosterRoutes } from './staff-roster.js';
import { digest } from '../clinical/connected/shared.js';
import { calendarDay } from '../clinical/connected/daily-shared.js';
import {
  allowedClinician,
  allowedClinicians,
  chooseMembership,
  confirmFrontDesk,
  frontDeskTransaction,
  FrontDeskRefusal,
  NO_SEAT,
  NOT_SHARED,
  staffMemberships,
  TWO_FACTOR_REQUIRED,
  type FrontDeskClinician,
} from './access.js';
import { birthDatesIn, cardKey, FOLD_FROM, FOLD_TO, foldName, nameKey, SQL_CARD_KEY, sqlNameKey } from './patient-match.js';

/**
 * The front desk: what a clinic's office staff can do with a paid seat.
 *
 * The day schedule of each clinician in the practice who allows it, booking,
 * moving, confirming, checking in and cancelling their visits, finding and
 * registering patients, and correcting a patient's contact details. Nothing
 * else of the chart: no route here reads a note, a transcript, a prescription,
 * a result, an allergy, a history or a visit's own notes, and every query names
 * the columns it returns.
 *
 * Every read and change is recorded in audit_logs under the clinician whose
 * record it is, with the staff member as the actor: reads by the routes below,
 * changes by the audit triggers on patients and appointments.
 *
 * A clinician opens their schedule to their practice's front desk themselves
 * (PUT /front-desk/clinician). Joining a practice does not do it.
 */

const uuid = z.string().uuid();
const VISIT_TYPES = ['new-patient', 'follow-up', 'urgent', 'telehealth', 'phone', 'annual-physical'] as const;
/** What the front desk may set a visit to. The visit itself is the clinician's: in-room onwards is theirs. */
const DESK_STATUSES = ['scheduled', 'confirmed', 'checked-in', 'cancelled', 'no-show'] as const;
/** A visit the front desk may still move: not started. */
const MOVABLE = new Set(['scheduled', 'confirmed']);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day, not in the future: "1990-02-31" is not one. */
const birthDate = z.string().regex(DAY).refine((value) => {
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d && y >= 1900 && date.getTime() <= Date.now();
}, 'Enter the date of birth.');

/** From a day ago (a walk-in recorded late) to two years ahead. */
function bookable(at: Date): boolean {
  return at.getTime() >= Date.now() - 86_400_000 && at.getTime() <= Date.now() + 2 * 365 * 86_400_000;
}
const OUT_OF_RANGE = { error: 'Choose a time from today up to two years ahead.', code: 'time_out_of_range' };
const NOTHING_TO_SEARCH = { error: 'Type at least two letters of the name, a date of birth or a health card number.', code: 'search_too_short' };

/** Visits in one answer, and patients in one search. Past either, the answer says there are more. */
const DAY_LIMIT = 3000;
const SEARCH_LIMIT = 20;

/**
 * Contact fields as the request sends them: absent means leave it as it is,
 * an empty value means clear it. Each is stored as the chart stores it.
 */
const clearable = (max: number) =>
  z.string().max(max).optional().transform((value) => (value === undefined ? undefined : value.trim() || null));

const contactFields = {
  phone: clearable(40),
  email: clearable(254)
    .refine((value) => value == null || z.string().email().safeParse(value).success, 'Enter a valid email address.')
    .transform((value) => (value == null ? value : value.toLowerCase())),
  address: clearable(300),
  // Letters and digits only (patients_health_card_shape), so "1234-567-890 AB"
  // and "1234567890AB" are the same card.
  healthCardNumber: z.string().max(40).optional()
    .transform((value) => (value === undefined ? undefined : value.toUpperCase().replace(/[^A-Z0-9]/g, '') || null))
    .refine((value) => value == null || /^[A-Z0-9]{6,14}$/.test(value), 'Enter the health card number as it is on the card.'),
  healthCardProvince: z.string().max(4).optional()
    .transform((value) => (value === undefined ? undefined : value.trim().toUpperCase() || null))
    .refine((value) => value == null || ['ON', 'BC', 'AB', 'QC', 'MB', 'SK', 'NS', 'NB', 'NL', 'PE', 'YT', 'NT', 'NU'].includes(value), 'Choose a province or territory.'),
};

/** The contact columns the front desk may write, by the name the request uses. A fixed map: no column comes from a request. */
const CONTACT_COLUMNS = {
  phone: 'phone',
  email: 'email',
  address: 'address',
  healthCardNumber: 'health_card_number',
  healthCardProvince: 'health_card_province',
} as const;

const registration = z.object({
  practiceId: uuid,
  clinicianId: uuid,
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  dateOfBirth: birthDate.optional(),
  // The staff member was shown who it may be, and says this is somebody else.
  confirmedNew: z.boolean().optional(),
  ...contactFields,
});

const contactChange = z.object({ practiceId: uuid, ...contactFields });

const booking = z.object({
  practiceId: uuid,
  clinicianId: uuid,
  patientId: uuid,
  scheduledAt: z.string().datetime({ offset: true }),
  durationMinutes: z.number().int().min(5).max(240).refine((m) => m % 5 === 0, 'Use a multiple of five minutes.'),
  appointmentType: z.enum(VISIT_TYPES),
  followup: z.object({id:uuid,revision:z.number().int().nonnegative(),mutationId:uuid}).strict().optional(),
});

const visitChange = z.object({
  practiceId: uuid,
  scheduledAt: z.string().datetime({ offset: true }).optional(),
  durationMinutes: z.number().int().min(5).max(240).refine((m) => m % 5 === 0, 'Use a multiple of five minutes.').optional(),
  status: z.enum(DESK_STATUSES).optional(),
  reason: z.string().trim().max(200).optional(),
}).refine((change) => change.scheduledAt !== undefined || change.durationMinutes !== undefined || change.status !== undefined, {
  message: 'Nothing to change.',
});

interface PatientRow {
  id: string;
  physician_id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  health_card_number: string | null;
  health_card_province: string | null;
}

// The first bound parameter keeps provincial card data out of US responses.
// Use the same projection for search, registration and contact edits.
const patientColumns = `id, physician_id, first_name, last_name, to_char(date_of_birth, 'YYYY-MM-DD') AS date_of_birth,
  phone, email, address,
  CASE WHEN $1::boolean THEN NULL ELSE health_card_number END AS health_card_number,
  CASE WHEN $1::boolean THEN NULL ELSE health_card_province END AS health_card_province`;

const patientOut = (row: PatientRow) => ({
  id: row.id,
  clinicianId: row.physician_id,
  firstName: row.first_name,
  lastName: row.last_name,
  dateOfBirth: row.date_of_birth,
  phone: row.phone,
  email: row.email,
  address: row.address,
  healthCardNumber: row.health_card_number,
  healthCardProvince: row.health_card_province,
});

interface VisitRow {
  id: string;
  physician_id: string;
  patient_id: string | null;
  patient_name: string;
  scheduled_at: Date;
  duration_minutes: number;
  appointment_type: string;
  status: string;
}

/** The only visit columns the front desk ever reads. The visit's own notes are the clinician's. */
const VISIT_COLUMNS = 'id, physician_id, patient_id, patient_name, scheduled_at, duration_minutes, appointment_type, status';

const visitOut = (row: VisitRow) => ({
  id: row.id,
  clinicianId: row.physician_id,
  patientId: row.patient_id,
  patientName: row.patient_name,
  scheduledAt: row.scheduled_at.toISOString(),
  durationMinutes: row.duration_minutes,
  appointmentType: row.appointment_type,
  status: row.status,
});

/** A read, recorded under the clinician whose record it was. */
async function recordView(executor: Executor, staffUserId: string, clinicianId: string, table: 'appointments' | 'patients', detail: Record<string, unknown>, patientId: string | null = null): Promise<void> {
  await executor.query(
    `INSERT INTO public.audit_logs (physician_id, actor_id, action, table_name, patient_id, new_values)
     VALUES ($1, $2, 'view', $3, $4, $5::jsonb)`,
    [clinicianId, staffUserId, table, patientId, JSON.stringify({ front_desk: true, ...detail })],
  );
}

const queryText = (req: Request, key: string): string | undefined => {
  const value = req.query[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

/** The practice and seat a staff request is for, refusing an uncovered seat. */
async function coveredMembership(req: Request, practiceId: string | undefined) {
  const membership = chooseMembership(await staffMemberships(req.actor.userId), practiceId);
  if (!membership.covered) throw NO_SEAT;
  if (membership.twoFactorMissing) throw TWO_FACTOR_REQUIRED;
  return membership;
}

async function sharedClinician(practiceId: string, clinicianId: string): Promise<FrontDeskClinician> {
  const clinician = await allowedClinician(practiceId, clinicianId);
  if (!clinician) throw NOT_SHARED;
  return clinician;
}

/**
 * Patients already on the clinician's list that a registration may be a second
 * copy of: the same health card; the same date of birth with the same last name,
 * or with the first and last names the other way round; or the same name, where
 * one of the two has no date of birth to tell them apart.
 *
 * A second chart for one patient is a safety problem and not only an untidy
 * list: the clinician opens the one with no allergies and no history in it.
 */
async function alreadyOnList(tx: Executor, us: boolean, input: z.infer<typeof registration>): Promise<PatientRow[]> {
  const fullName = sqlNameKey('first_name || last_name', '$7', '$8');
  const { rows } = await tx.query<PatientRow>(
    `SELECT ${patientColumns}
       FROM public.patients
      WHERE physician_id = $2 AND archived_at IS NULL
        AND (
          (NOT $1::boolean AND ${SQL_CARD_KEY} = $3::text)
          OR (date_of_birth = $4::date AND (${sqlNameKey('last_name', '$7', '$8')} = $5::text OR ${fullName} = ANY($6::text[])))
          OR (($4::date IS NULL OR date_of_birth IS NULL) AND ${fullName} = ANY($6::text[]))
        )
      ORDER BY last_name, first_name, id
      LIMIT 5`,
    [us, input.clinicianId, input.healthCardNumber ? cardKey(input.healthCardNumber) : null, input.dateOfBirth ?? null, nameKey(input.lastName),
      [nameKey(input.firstName + input.lastName), nameKey(input.lastName + input.firstName)], FOLD_FROM, FOLD_TO],
  );
  return rows;
}

/** Whose records an answer showed, for the audit log: a count cannot answer "who looked at mine?". */
const shown = (ids: Array<string | null>) => [...new Set(ids.filter((id): id is string => id !== null))];

function databaseRefusal(error: unknown): FrontDeskRefusal | null {
  const code = (error as { code?: string }).code;
  if (code === '23P01') return new FrontDeskRefusal(409, 'visit_overlaps', 'That time overlaps another visit for this clinician.');
  if (code === '23514') return new FrontDeskRefusal(409, 'visit_change_refused', 'That change is not allowed for this visit.');
  return null;
}

export function frontDeskRoutes(app: Express): void {
  app.use('/front-desk', authenticate);
  receptionRoutes(app);
  const reads = limiter(120, 60_000);
  const writes = limiter(60, 60_000);
  app.post('/front-desk/short-notice/:action',writes,async(req,res)=>{
    res.set('Cache-Control','no-store');
    const data=await cancellationAction(req.actor.userId,String(req.params.action),req.body).catch((e:unknown)=>{throw databaseRefusal(e)??e;});
    res.json(data);
  });
  app.post('/front-desk/delivery', reads, async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await deliveryQueue(req.actor.userId, req.body));
  });
  app.post('/front-desk/delivery/report', writes, async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await reportDelivery(req.actor.userId, req.body));
  });
  clinicDialRoutes(app);
  arrivalRoutes(app);
  staffRosterRoutes(app);
  app.post('/front-desk/followups/dial-preview',reads,async(req,res)=>{res.set('Cache-Control','no-store').json(await clinicDial(req.actor.userId,req.body,'preview'));});
  app.post('/front-desk/followups/dial-start',limiter(8,60000),async(req,res)=>{res.set('Cache-Control','no-store').json(await clinicDial(req.actor.userId,req.body,'start'));});

  /**
   * The clinician's side: the practices they work in as a clinician, and
   * whether each one's front desk may run their schedule.
   */
  app.get('/front-desk/clinician', async (req, res) => {
    const { rows } = await adminPool.query<{ id: string; name: string; role: string; allowed: boolean; staff_seats: number | null }>(
      `SELECT p.id, p.name, m.role,
              EXISTS (SELECT 1 FROM public.practice_front_desk_access a WHERE a.practice_id = p.id AND a.physician_id = m.user_id) AS allowed,
              (SELECT ss.seats FROM public.practice_staff_subscriptions ss
                WHERE ss.practice_id = p.id AND ss.status IN ('active', 'past_due')) AS staff_seats
         FROM public.practice_members m
         JOIN public.practices p ON p.id = m.practice_id
        WHERE m.user_id = $1 AND m.is_active AND m.role IN ('owner', 'admin', 'provider')
        ORDER BY p.name, p.id
        LIMIT 20`,
      [req.actor.userId],
    );
    res.json({
      practices: rows.map((row) => ({ id: row.id, name: row.name, role: row.role, allowed: row.allowed, staffSeats: row.staff_seats ?? 0 })),
      staffSeatsOnSale: staffCheckoutAvailable(),
    });
  });

  app.put('/front-desk/clinician', writes, async (req, res) => {
    const input = z.object({ practiceId: uuid, allowed: z.boolean() }).parse(req.body);
    const userId = req.actor.userId;
    const client = await adminPool.connect();
    try {
      await client.query('BEGIN');
      const member = await client.query(
        `SELECT 1 FROM public.practice_members
          WHERE practice_id = $1 AND user_id = $2 AND is_active AND role IN ('owner', 'admin', 'provider')
          FOR SHARE`,
        [input.practiceId, userId],
      );
      if (!member.rows[0]) {
        await client.query('ROLLBACK');
        return void res.status(404).json({ error: 'You are not a clinician in that practice.', code: 'not_practice_clinician' });
      }
      const changed = input.allowed
        ? await client.query(
          `INSERT INTO public.practice_front_desk_access (practice_id, physician_id) VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [input.practiceId, userId],
        )
        : await client.query('DELETE FROM public.practice_front_desk_access WHERE practice_id = $1 AND physician_id = $2', [input.practiceId, userId]);
      if (changed.rowCount) {
        await client.query(
          `INSERT INTO public.audit_logs (physician_id, actor_id, action, table_name, new_values)
           VALUES ($1, $1, 'update', 'practice_front_desk_access', $2::jsonb)`,
          [userId, JSON.stringify({ practice_id: input.practiceId, allowed: input.allowed })],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    res.json({ practiceId: input.practiceId, allowed: input.allowed });
  });

  /** The staff member's practices, the one chosen, and whose schedules it may run. */
  app.get('/front-desk', reads, async (req, res) => {
    const memberships = await staffMemberships(req.actor.userId);
    const chosen = chooseMembership(memberships, queryText(req, 'practiceId'));
    res.json({
      practices: memberships.map((m) => ({ id: m.practiceId, name: m.practiceName, state: m.state, covered: m.covered, twoFactorNeeded: m.twoFactorMissing })),
      practice: { id: chosen.practiceId, name: chosen.practiceName, ...(chosen.country === 'US' ? { country: 'US' } : {}), state: chosen.state, covered: chosen.covered, twoFactorNeeded: chosen.twoFactorMissing },
      // Nobody's schedule is named to an account the desk would refuse.
      clinicians: chosen.covered && !chosen.twoFactorMissing ? await allowedClinicians(chosen.practiceId) : [],
      timeZone: config.CLINIC_TIME_ZONE,
    });
  });

  /**
   * One day of the clinicians' visits, in the clinic's time zone.
   *
   * A desk that is left open asks again every minute, naming the version it has
   * on screen (`known`). Until something in the day changes it is answered
   * "unchanged", with nobody's visits and nothing new to put in the audit log.
   *
   * Whose schedules are open is part of the answer: a clinician who closes
   * theirs leaves the page, instead of staying on it with an empty day.
   */
  app.get('/front-desk/schedule', reads, async (req, res) => {
    const membership = await coveredMembership(req, queryText(req, 'practiceId'));
    const asked = calendarDay.safeParse(queryText(req, 'date'));
    if (!asked.success) return void res.status(400).json({ error: 'Choose a day.', code: 'invalid_request' });
    const date = asked.data;
    const clinicians = await allowedClinicians(membership.practiceId);
    const ids = clinicians.map((c) => c.id);
    const { rows } = ids.length === 0 ? { rows: [] as VisitRow[] } : await adminPool.query<VisitRow>(
      `SELECT ${VISIT_COLUMNS}
         FROM public.appointments
        WHERE physician_id = ANY($1::uuid[])
          AND scheduled_at >= ($2::date)::timestamp AT TIME ZONE $3
          AND scheduled_at < (($2::date) + 1)::timestamp AT TIME ZONE $3
        ORDER BY scheduled_at, id
        LIMIT ${DAY_LIMIT + 1}`,
      [ids, date, config.CLINIC_TIME_ZONE],
    );
    const more = rows.length > DAY_LIMIT;
    const visits = rows.slice(0, DAY_LIMIT);
    const version = digest([clinicians, visits.map(visitOut), more]);
    const answer = { date, timeZone: config.CLINIC_TIME_ZONE, version, more };
    if (queryText(req, 'known') === version) return void res.json({ ...answer, unchanged: true, visits: [] });
    for (const clinician of clinicians) {
      const theirs = visits.filter((row) => row.physician_id === clinician.id);
      await recordView(adminPool, req.actor.userId, clinician.id, 'appointments', {
        view: 'day_schedule',
        date,
        visits: theirs.length,
        patient_ids: shown(theirs.map((row) => row.patient_id)),
      });
    }
    res.json({ ...answer, clinicians, visits: visits.map(visitOut) });
  });

  /** Finds a clinician's patients by name, date of birth or health card number. No list of everyone. */
  app.get('/front-desk/patients', reads, async (req, res) => {
    const membership = await coveredMembership(req, queryText(req, 'practiceId'));
    const clinicianId = uuid.parse(queryText(req, 'clinicianId'));
    await sharedClinician(membership.practiceId, clinicianId);
    const q = queryText(req, 'q') ?? '';
    const dates = birthDatesIn(q);
    // A comma separates "surname,given name". Strip wildcards before constructing LIKE patterns.
    const words = dates.length > 0 ? [] : foldName(q.replace(/[,%_\\]/g, ' ')).split(' ').filter(Boolean).slice(0, 3);
    const digits = q.replace(/\D/g, '');
    if (q.length < 2 || q.length > 80 || (dates.length === 0 && digits.length < 6 && words.join('').length < 2)) {
      return void res.status(400).json(NOTHING_TO_SEARCH);
    }
    // A joined spelling can span a hyphen in either name, never the boundary between them.
    const searchableName = `(${sqlNameKey('first_name', '$6', '$7')} || ' ' || ${sqlNameKey('last_name', '$6', '$7')})`;
    const { rows } = await adminPool.query<PatientRow>(
      `SELECT ${patientColumns}
         FROM public.patients
        WHERE physician_id = $2 AND archived_at IS NULL
          AND (
            (cardinality($3::text[]) > 0 AND ${searchableName} LIKE ALL ($3::text[]))
            OR date_of_birth = ANY($4::date[])
            OR (NOT $1::boolean AND length($5::text) >= 6 AND regexp_replace(coalesce(health_card_number, ''), '\\D', '', 'g') LIKE $5::text || '%')
          )
        ORDER BY last_name, first_name, id
        LIMIT ${SEARCH_LIMIT + 1}`,
      [membership.country === 'US', clinicianId, words.map((word) => `%${word}%`), dates, digits, FOLD_FROM, FOLD_TO],
    );
    const found = rows.slice(0, SEARCH_LIMIT);
    await recordView(adminPool, req.actor.userId, clinicianId, 'patients', { view: 'patient_search', results: found.length, patient_ids: shown(found.map((row) => row.id)) });
    // Said, not left out in silence: a patient past the end of the list looks like one who is not on it.
    res.json({ patients: found.map(patientOut), more: rows.length > SEARCH_LIMIT });
  });

  /**
   * Registers a patient on a clinician's list: who they are and how to reach
   * them, nothing clinical.
   *
   * 201 with the patient. Or 200 with `patient: null` and the patients already
   * on the list it may be (`matches`): nobody was registered, and the desk picks
   * one of them or sends it again with `confirmedNew`.
   */
  app.post('/front-desk/patients', writes, async (req, res) => {
    const input = registration.parse(req.body);
    const outcome = await frontDeskTransaction<{ patient: PatientRow; matches: null } | { patient: null; matches: PatientRow[] }>(req.actor.userId, async (tx) => {
      const membership = await confirmFrontDesk(tx, req.actor.userId, input.practiceId, input.clinicianId);
      if (membership.country === 'US' && (input.healthCardNumber !== undefined || input.healthCardProvince !== undefined)) {
        throw new FrontDeskRefusal(400, 'invalid_request', 'This practice does not use provincial health cards.');
      }
      if (!input.confirmedNew) {
        // Two desks registering one patient at once: the second waits here, then finds the first's.
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`front-desk-registration:${input.clinicianId}`]);
        const matches = await alreadyOnList(tx, membership.country === 'US', input);
        if (matches.length > 0) {
          await recordView(tx, req.actor.userId, input.clinicianId, 'patients', { view: 'registration_match', results: matches.length, patient_ids: shown(matches.map((row) => row.id)) });
          return { patient: null, matches };
        }
      }
      const { rows } = await tx.query<PatientRow>(
        `INSERT INTO public.patients
           (id, physician_id, first_name, last_name, date_of_birth, phone, email, address, health_card_number, health_card_province)
         VALUES (gen_random_uuid(), $2, $3, $4, $5::date, $6, $7, $8, $9, $10)
         RETURNING ${patientColumns}`,
        [membership.country === 'US', input.clinicianId, input.firstName, input.lastName, input.dateOfBirth ?? null, input.phone ?? null, input.email ?? null,
          input.address ?? null, input.healthCardNumber ?? null, input.healthCardProvince ?? null],
      );
      return { patient: rows[0]!, matches: null };
    });
    if (outcome.matches) return void res.json({ patient: null, matches: outcome.matches.map(patientOut) });
    res.status(201).json({ patient: patientOut(outcome.patient) });
  });

  /** Corrects how to reach a patient, and their health card. Name and date of birth stay with the clinician. */
  app.patch('/front-desk/patients/:id', writes, async (req, res) => {
    const patientId = uuid.parse(req.params.id);
    const input = contactChange.parse(req.body);
    const changes = (Object.keys(CONTACT_COLUMNS) as Array<keyof typeof CONTACT_COLUMNS>).filter((key) => input[key] !== undefined);
    if (changes.length === 0) return void res.status(400).json({ error: 'Nothing to change.', code: 'invalid_request' });
    const patient = await frontDeskTransaction(req.actor.userId, async (tx) => {
      const owner = (await tx.query<{ physician_id: string }>(
        'SELECT physician_id FROM public.patients WHERE id = $1 AND archived_at IS NULL',
        [patientId],
      )).rows[0];
      if (!owner) throw NOT_SHARED;
      const membership = await confirmFrontDesk(tx, req.actor.userId, input.practiceId, owner.physician_id);
      if (membership.country === 'US' && (input.healthCardNumber !== undefined || input.healthCardProvince !== undefined)) {
        throw new FrontDeskRefusal(400, 'invalid_request', 'This practice does not use provincial health cards.');
      }
      const { rows } = await tx.query<PatientRow>(
        `UPDATE public.patients
            SET ${changes.map((key, i) => `${CONTACT_COLUMNS[key]} = $${i + 4}`).join(', ')}
          WHERE id = $2 AND physician_id = $3 AND archived_at IS NULL
          RETURNING ${patientColumns}`,
        [membership.country === 'US', patientId, owner.physician_id, ...changes.map((key) => input[key] ?? null)],
      );
      if (!rows[0]) throw NOT_SHARED;
      return rows[0];
    });
    res.json({ patient: patientOut(patient) });
  });

  // A scheduling-only queue. No clinical free text, note identifier or drug name.
  app.post('/front-desk/followups/history',reads,async(req,res)=>{
    res.set('Cache-Control','no-store').json(await deskCallbacks(req.actor.userId,req.body,false));
  });
  app.post('/front-desk/followups/callback',writes,async(req,res)=>{
    res.set('Cache-Control','no-store').json(await deskCallbacks(req.actor.userId,req.body,true));
  });
  app.post('/front-desk/followups', reads, async (req,res) => {
    res.set('Cache-Control','no-store');
    const b=z.object({practiceId:uuid,clinicianId:uuid,cursor:z.object({day:calendarDay,id:uuid}).strict().optional()}).strict().parse(req.body);
    const result=await frontDeskTransaction(req.actor.userId,async tx=>{
      await confirmFrontDesk(tx,req.actor.userId,b.practiceId,b.clinicianId);
      const {rows}=await tx.query(`SELECT r.id,r.patient_id AS "patientId",p.first_name||' '||p.last_name AS "patientName",
        r.from_day::text AS "fromDay",r.through_day::text AS "throughDay",coalesce(link.revision,0) AS revision,${bookingState} AS state,cb.summary AS "lastCallback"
        FROM private.visit_booking_requests r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL
        ${bookingJoin} ${latestCallbackJoin} WHERE r.practice_id=$1 AND r.physician_id=$2 AND r.withdrawn_at IS NULL AND ${noDirective}
        AND (${bookingState}) IN ('requested','rebook') AND ($3::date IS NULL OR (r.through_day,r.id)>($3::date,$4::uuid))
        ORDER BY r.through_day,r.id LIMIT 26`,[b.practiceId,b.clinicianId,b.cursor?.day??null,b.cursor?.id??null]);
      await recordView(tx,req.actor.userId,b.clinicianId,'appointments',{operation:'followup_queue',practice_id:b.practiceId});
      return {items:rows.slice(0,25),next:rows.length>25?{day:rows[24].throughDay,id:rows[24].id}:null};
    });
    res.json(result);
  });

  /** Books a visit with a clinician, for one of that clinician's patients. */
  app.post('/front-desk/visits', writes, async (req, res) => {
    const input = booking.parse(req.body);
    const at = new Date(input.scheduledAt);
    if (!bookable(at)) return void res.status(400).json(OUT_OF_RANGE);
    const visit = await frontDeskTransaction(req.actor.userId, async (tx) => {
      await confirmFrontDesk(tx, req.actor.userId, input.practiceId, input.clinicianId);
      const f=input.followup;
      const fingerprint=f?digest([input.practiceId,input.clinicianId,input.patientId,f.id,f.revision,at.toISOString(),input.durationMinutes,input.appointmentType]):'';
      if(f){
        // Lock only the request first; a second receptionist must observe the first booking.
        const args=[f.id,input.patientId,input.clinicianId,input.practiceId];
        const locked=await tx.query(`SELECT r.id FROM private.visit_booking_requests r JOIN public.patients p ON p.id=r.patient_id
          AND p.physician_id=r.physician_id AND p.archived_at IS NULL WHERE r.id=$1 AND r.patient_id=$2 AND r.physician_id=$3
          AND r.practice_id=$4 AND r.withdrawn_at IS NULL AND ${noDirective} FOR UPDATE OF r FOR SHARE OF p`,args);
        if(!locked.rowCount)throw NOT_SHARED;
        const replay=(await tx.query('SELECT appointment_id,fingerprint FROM private.visit_booking_links WHERE request_id=$1 AND mutation_id=$2',[f.id,f.mutationId])).rows[0];
        if(replay){
          const old=replay.fingerprint===fingerprint&&(await tx.query<VisitRow>(`SELECT ${VISIT_COLUMNS} FROM public.appointments WHERE id=$1 AND patient_id=$2 AND physician_id=$3`,[replay.appointment_id,input.patientId,input.clinicianId])).rows[0];
          if(!old)throw new FrontDeskRefusal(409,'followup_changed','Booking changed. Refresh the list.');
          return old;
        }
        const row=(await tx.query(`SELECT ${bookingState} AS state,coalesce(link.revision,0) AS revision,
          ($2::timestamptz>=now() AND ($2::timestamptz AT TIME ZONE $3)::date BETWEEN r.from_day AND r.through_day) AS within
          FROM private.visit_booking_requests r ${bookingJoin} WHERE r.id=$1`,[f.id,at.toISOString(),config.CLINIC_TIME_ZONE])).rows[0];
        if(!row?.within||row.revision!==f.revision||!['requested','rebook'].includes(row.state)||input.appointmentType!=='follow-up')
          throw new FrontDeskRefusal(409,'followup_changed','Check the requested window and refresh the booking status.');
      }
      const patient = (await tx.query<{ first_name: string; last_name: string }>(
        'SELECT first_name, last_name FROM public.patients WHERE id = $1 AND physician_id = $2 AND archived_at IS NULL FOR SHARE',
        [input.patientId, input.clinicianId],
      )).rows[0];
      if (!patient) throw new FrontDeskRefusal(404, 'patient_not_found', 'That patient is not on this clinician’s list.');
      const { rows } = await tx.query<VisitRow>(
        `INSERT INTO public.appointments
           (physician_id, patient_id, patient_name, appointment_type, scheduled_at, duration_minutes, status)
         VALUES ($1, $2, $3, $4, $5::timestamptz, $6, 'scheduled')
         RETURNING ${VISIT_COLUMNS}`,
        [input.clinicianId, input.patientId, `${patient.first_name} ${patient.last_name}`, input.appointmentType, at.toISOString(), input.durationMinutes],
      );
      if(f)await tx.query('INSERT INTO private.visit_booking_links(request_id,revision,appointment_id,mutation_id,fingerprint) VALUES($1,$2,$3,$4,$5)',
        [f.id,f.revision+1,rows[0]!.id,f.mutationId,fingerprint]);
      return rows[0]!;
    }).catch((error: unknown) => { throw databaseRefusal(error) ?? error; });
    res.status(201).json({ visit: visitOut(visit) });
  });

  /** Moves, confirms, checks in or cancels a visit. Once the visit has started it is the clinician's. */
  app.patch('/front-desk/visits/:id', writes, async (req, res) => {
    const visitId = uuid.parse(req.params.id);
    const input = visitChange.parse(req.body);
    if (input.scheduledAt !== undefined && !bookable(new Date(input.scheduledAt))) return void res.status(400).json(OUT_OF_RANGE);
    const visit = await frontDeskTransaction(req.actor.userId, async (tx) => {
      const current = (await tx.query<VisitRow>(`SELECT ${VISIT_COLUMNS} FROM public.appointments WHERE id = $1 FOR UPDATE`, [visitId])).rows[0];
      if (!current) throw NOT_SHARED;
      await confirmFrontDesk(tx, req.actor.userId, input.practiceId, current.physician_id);
      // Before it starts, a visit is the front desk's to move or close. After
      // check-in only one thing is: a patient who leaves before being seen.
      const started = !MOVABLE.has(current.status);
      const moving = input.scheduledAt !== undefined || input.durationMinutes !== undefined;
      const statusChange = input.status !== undefined && input.status !== current.status;
      const leftBeforeSeen = current.status === 'checked-in' && input.status === 'cancelled';
      if (started && (moving || (statusChange && !leftBeforeSeen))) {
        throw new FrontDeskRefusal(409, 'visit_started', 'This visit has started. Only the clinician can change it now.');
      }
      const { rows } = await tx.query<VisitRow>(
        `UPDATE public.appointments
            SET scheduled_at = COALESCE($3::timestamptz, scheduled_at),
                duration_minutes = COALESCE($4, duration_minutes),
                status = COALESCE($5, status),
                last_event_reason = $6
          WHERE id = $1 AND physician_id = $2
          RETURNING ${VISIT_COLUMNS}`,
        [visitId, current.physician_id, input.scheduledAt ?? null, input.durationMinutes ?? null, input.status ?? null, input.reason ?? null],
      );
      return rows[0]!;
    }).catch((error: unknown) => { throw databaseRefusal(error) ?? error; });
    res.json({ visit: visitOut(visit) });
  });

  app.use('/front-desk', answerRefusals);
}

/** A refusal or an unreadable request is the caller's to fix, and is answered as one. */
function answerRefusals(error: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (error instanceof FrontDeskRefusal) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: 'That request could not be read. Check the values and try again.', code: 'invalid_request' });
    return;
  }
  next(error);
}
