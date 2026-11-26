import type { Express } from 'express';
import { withActor, type Actor, type Executor } from '../db.js';
import { authenticate, limiter } from '../middleware.js';

/**
 * The reminder policy the screen edits and the hourly job reads.
 *
 * GET returns defaults with `saved: false` when the practice has never saved
 * anything. That is not a hidden enabled policy: the job selects real rows only,
 * so a practice with no row is never contacted. PUT is what creates the row,
 * and the screen only reports success after this module has returned it.
 */

export class ReminderSettingsError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface ReminderSettings {
  enabled: boolean;
  visitReminderHoursBefore: number;
  portalMessageNudge: boolean;
  followUpNudge: boolean;
  includeClinicName: boolean;
  channel: 'email';
  updatedAt: string | null;
}

export interface ReminderSettingsState {
  practice: { id: string; name: string } | null;
  saved: boolean;
  settings: ReminderSettings;
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: false,
  visitReminderHoursBefore: 48,
  portalMessageNudge: false,
  followUpNudge: false,
  includeClinicName: false,
  channel: 'email',
  updatedAt: null,
};

const ALLOWED_KEYS = new Set([
  'enabled',
  'visitReminderHoursBefore',
  'portalMessageNudge',
  'followUpNudge',
  'includeClinicName',
  'channel',
]);

interface Practice {
  id: string;
  name: string;
}

interface SettingsRow {
  enabled: boolean;
  visit_reminder_hours_before: number;
  portal_message_nudge: boolean;
  follow_up_nudge: boolean;
  include_clinic_name: boolean;
  channel: 'email';
  updated_at: Date;
}

/**
 * The practice a physician's reminder policy belongs to.
 *
 * The schema has no patients.practice_id, so a reminder is scoped to the
 * clinician, and the practice stored on the row is what the job's email may
 * name when the practice opts in. The primary practice is the one the account
 * owns or administers, otherwise its oldest active membership. Deterministic on
 * purpose: the same account must edit the same row on every visit.
 */
async function primaryPractice(tx: Executor, actor: Actor): Promise<Practice | null> {
  const { rows } = await tx.query<Practice>(
    `SELECT pm.practice_id AS id, p.name
       FROM public.practice_members pm
       JOIN public.practices p ON p.id = pm.practice_id
      WHERE pm.user_id = $1 AND pm.is_active
      ORDER BY CASE pm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
               pm.joined_at, pm.practice_id
      LIMIT 1`,
    [actor.userId],
  );
  return rows[0] ?? null;
}

function toSettings(row: SettingsRow | undefined): ReminderSettings {
  if (!row) return { ...DEFAULT_REMINDER_SETTINGS };
  return {
    enabled: row.enabled,
    visitReminderHoursBefore: row.visit_reminder_hours_before,
    portalMessageNudge: row.portal_message_nudge,
    followUpNudge: row.follow_up_nudge,
    includeClinicName: row.include_clinic_name,
    channel: row.channel,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function loadReminderSettings(actor: Actor): Promise<ReminderSettingsState> {
  return withActor(actor, async (tx) => {
    const practice = await primaryPractice(tx, actor);
    if (!practice) {
      return { practice: null, saved: false, settings: { ...DEFAULT_REMINDER_SETTINGS } };
    }
    const { rows } = await tx.query<SettingsRow>(
      `SELECT enabled, visit_reminder_hours_before, portal_message_nudge,
              follow_up_nudge, include_clinic_name, channel, updated_at
         FROM public.reminder_settings
        WHERE physician_id = $1 AND practice_id = $2`,
      [actor.userId, practice.id],
    );
    return { practice, saved: Boolean(rows[0]), settings: toSettings(rows[0]) };
  });
}

function readBoolean(body: Record<string, unknown>, key: string): boolean {
  const value = body[key];
  if (typeof value !== 'boolean') throw new ReminderSettingsError(400, `${key} must be true or false`);
  return value;
}

function readHours(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 24 || value > 168) {
    throw new ReminderSettingsError(400, 'Visit reminders must be between 24 and 168 hours before the visit');
  }
  return value;
}

export interface ReminderSettingsInput {
  enabled: boolean;
  visitReminderHoursBefore: number;
  portalMessageNudge: boolean;
  followUpNudge: boolean;
  includeClinicName: boolean;
  channel: 'email';
}

export function readReminderSettingsInput(body: unknown): ReminderSettingsInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ReminderSettingsError(400, 'Send the reminder settings as an object');
  }
  const record = body as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_KEYS.has(key)) throw new ReminderSettingsError(400, 'Unknown reminder setting');
  }
  if (record.channel !== 'email') throw new ReminderSettingsError(400, 'Email is the only supported reminder channel');
  return {
    enabled: readBoolean(record, 'enabled'),
    visitReminderHoursBefore: readHours(record.visitReminderHoursBefore),
    portalMessageNudge: readBoolean(record, 'portalMessageNudge'),
    followUpNudge: readBoolean(record, 'followUpNudge'),
    includeClinicName: readBoolean(record, 'includeClinicName'),
    channel: 'email',
  };
}

export async function saveReminderSettings(
  actor: Actor,
  body: unknown,
): Promise<ReminderSettingsState> {
  const input = readReminderSettingsInput(body);
  return withActor(actor, async (tx) => {
    const practice = await primaryPractice(tx, actor);
    if (!practice) {
      throw new ReminderSettingsError(409, 'Link this account to a practice before saving reminder settings');
    }
    const { rows } = await tx.query<SettingsRow>(
      `INSERT INTO public.reminder_settings
         (physician_id, practice_id, enabled, visit_reminder_hours_before,
          portal_message_nudge, follow_up_nudge, include_clinic_name, channel, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
       ON CONFLICT (physician_id, practice_id) DO UPDATE
         SET enabled = EXCLUDED.enabled,
             visit_reminder_hours_before = EXCLUDED.visit_reminder_hours_before,
             portal_message_nudge = EXCLUDED.portal_message_nudge,
             follow_up_nudge = EXCLUDED.follow_up_nudge,
             include_clinic_name = EXCLUDED.include_clinic_name,
             channel = EXCLUDED.channel,
             updated_at = now()
       RETURNING enabled, visit_reminder_hours_before, portal_message_nudge,
                 follow_up_nudge, include_clinic_name, channel, updated_at`,
      [
        actor.userId,
        practice.id,
        input.enabled,
        input.visitReminderHoursBefore,
        input.portalMessageNudge,
        input.followUpNudge,
        input.includeClinicName,
        input.channel,
      ],
    );
    return { practice, saved: true, settings: toSettings(rows[0]) };
  });
}

export function reminderSettingsRoutes(app: Express): void {
  app.get('/reminders/settings', authenticate, limiter(120, 60_000), async (req, res) => {
    try {
      res.json(await loadReminderSettings(req.actor));
    } catch (error) {
      if (error instanceof ReminderSettingsError) return res.status(error.status).json({ error: error.message });
      req.log.error({ err: error }, 'could not read reminder settings');
      res.status(500).json({ error: 'Could not read reminder settings' });
    }
  });

  app.put('/reminders/settings', authenticate, limiter(30, 60_000), async (req, res) => {
    try {
      // 200 with the saved row, not a bare 204: the screen updates its state
      // from this response and only then says the change was saved.
      res.json(await saveReminderSettings(req.actor, req.body));
    } catch (error) {
      if (error instanceof ReminderSettingsError) return res.status(error.status).json({ error: error.message });
      req.log.error({ err: error }, 'could not save reminder settings');
      res.status(500).json({ error: 'Could not save reminder settings' });
    }
  });
}
