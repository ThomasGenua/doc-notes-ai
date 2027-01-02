import { z } from 'zod';
import type { Actor, Executor } from '../../db.js';
import { regionalPractice } from '../../account/workspace-region.js';
import { practiceBilling, type Agreement } from '../../billing/visit-review.js';
import { config } from '../../config.js';
import { resolveUsRoute } from '../../ai/us-routing.js';
import { backupConfigProblems } from '../../cron/run-backup.js';
import { findJob } from '../../cron/jobs.js';
import { prepareExchange, syntheticClaim, verifyRehearsal } from '../../release/hype-exchange.js';
import { digest, id, parse, WorkflowError } from './shared.js';
import { capacity, weeklyRecovery } from './clinic-rollups.js';

type Clinic = NonNullable<Awaited<ReturnType<typeof regionalPractice>>>;
const practice = z.object({ practiceId: id }).strict();
const scope = z.enum(['weekly', 'capacity']);
const column = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/)
  .refine((v) => !['prototype', 'constructor'].includes(v.toLowerCase()));
export const mapping = z
  .object({ requestId: column, day: column, code: column, diagnosis: column, units: column, amount: column })
  .strict()
  .refine(
    (values) => new Set(Object.values(values).map((k) => k.toLowerCase())).size === 6,
    'Choose a distinct column per field.',
  );
const checklist = z
  .object({ transport: z.boolean(), privacy: z.boolean(), receipt: z.boolean(), corrections: z.boolean() })
  .strict();
const defaults = {
  requestId: 'requestId',
  day: 'day',
  code: 'code',
  diagnosis: 'diagnosis',
  units: 'units',
  amount: 'amount',
};
export function exampleRows(fields: z.infer<typeof mapping>) {
  return syntheticClaim.services.map((row) => ({
    [fields.requestId]: 'SYNTHETIC-ONLY',
    [fields.day]: syntheticClaim.day,
    [fields.code]: row.code,
    [fields.diagnosis]: row.diagnosis,
    [fields.units]: row.units,
    [fields.amount]: row.amount,
  }));
}
function hypeAgreement(contract: Agreement | undefined) {
  const expected = process.env.HYPE_PARTNER_CODE?.trim() || 'hype';
  return contract?.partner === expected ? contract : undefined;
}
function healthTarget(contract?: Agreement) {
  // The operator explicitly approves a public sandbox health check. Never
  // accept a URL, credentials, redirect, or chart data from the browser.
  const raw = process.env.HYPE_SANDBOX_HEALTH_URL;
  if (!raw || !contract?.endpoint) return null;
  try {
    const url = new URL(raw);
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.origin === new URL(contract.endpoint).origin &&
      url.href !== new URL(contract.endpoint).href &&
      (!contract.statusEndpoint || url.href !== new URL(contract.statusEndpoint).href)
    )
      return url;
  } catch {
    /* invalid config */
  }
  return null;
}
export async function checkSandbox(contract?: Agreement) {
  const url = healthTarget(contract);
  if (!url) return 'unconfigured';
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(4000),
    });
    return response.ok ? 'reachable' : 'failed';
  } catch {
    return 'failed';
  }
}
export function recentJob(
  name: string,
  run: { outcome: string; finished_at: Date | null; skipped: boolean } | undefined,
  now = Date.now(),
) {
  const job = findJob(name);
  if (!run?.finished_at || !job || run.skipped || run.outcome !== 'success') return false;
  const age = now - run.finished_at.getTime();
  return age >= 0 && age <= job.intervalMs;
}
async function readiness(tx: Executor, clinic: Clinic, ontario: boolean) {
  const jobs = (
    await tx.query(`SELECT DISTINCT ON (job) job,outcome,finished_at,
 coalesce(detail->>'skipped'='true',false) AS skipped FROM public.scheduled_job_runs
 WHERE job IN ('backup','restore-drill') ORDER BY job,started_at DESC,id DESC`)
  ).rows;
  const backup = jobs.find((j) => j.job === 'backup'),
    drill = jobs.find((j) => j.job === 'restore-drill');
  const region = process.env.AWS_REGION;
  const country = clinic.country;
  const regionMatches =
    !!region &&
    (country === 'CA'
      ? /^ca-(central|west)-1$/.test(region)
      : country === 'US'
        ? /^us-(east|west)-[12]$/.test(region)
        : false);
  let routing = false;
  if (country === 'US') {
    try {
      routing = Boolean(resolveUsRoute('US', 'chat') && resolveUsRoute('US', 'transcription'));
    } catch {
      /* policy blocked */
    }
  }
  const integration = (
    await tx.query(
      `SELECT count(*)::int AS integrations,count(*) FILTER(WHERE status='connected' AND mode='live' AND last_connection_test_status='passed')::int AS live
 FROM public.oscar_integrations WHERE practice_id=$1`,
      [clinic.id],
    )
  ).rows[0];
  return {
    backupConfigured:
      !backupConfigProblems().length &&
      !!process.env.BACKUP_AGE_RECIPIENT &&
      !!process.env.BACKUP_S3_DEST &&
      !!process.env.BACKUP_S3_EXPECTED_BUCKET_OWNER &&
      process.env.BACKUP_DISABLED !== 'true',
    backup: recentJob('backup', backup),
    backupAt: backup?.finished_at ?? null,
    restore: recentJob('restore-drill', drill),
    restoreAt: drill?.finished_at ?? null,
    scheduler: process.env.SCHEDULER_DISABLED !== 'true',
    storageRegion: regionMatches,
    routing: country === 'US' ? routing : null,
    timeZone: config.CLINIC_TIME_ZONE,
    jurisdiction: !!country && (!['CA', 'US'].includes(country) || !!clinic.subdivision?.trim()),
    ontario,
    oscar: integration?.integrations ?? 0,
    live: config.OSCAR_LIVE_MODE_ENABLED ? (integration?.live ?? 0) : 0,
  };
}
async function log(tx: Executor, actor: Actor, practiceId: string, operation: string) {
  await tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values)
 VALUES($1,$1,'update','practices',$2,$3::jsonb)`,
    [actor.userId, practiceId, JSON.stringify({ operation })],
  );
}
async function partner(tx: Executor, actor: Actor, clinic: Clinic, action: string, raw: unknown) {
  const contract = hypeAgreement((await practiceBilling(tx, actor))?.contract);
  let result = null;
  if (action === 'sandbox-test' || action === 'sandbox-save') {
    const b = parse(
      practice.extend({ version: z.int().nonnegative(), mapping, checklist, confirmed: z.literal(true) }),
      raw,
    );
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['partner-rehearsal:' + clinic.id]);
    const current = (
      await tx.query('SELECT version FROM private.partner_rehearsal WHERE practice_id=$1 FOR UPDATE', [
        clinic.id,
      ])
    ).rows[0];
    if ((current?.version ?? 0) !== b.version)
      throw new WorkflowError(409, 'Partner setup changed. Reload the current settings.');
    if (action === 'sandbox-test') {
      // Bind this in-process exercise to the proposed synthetic layout only.
      const fingerprint = digest(exampleRows(b.mapping)).slice(0, 40);
      const test = await verifyRehearsal(prepareExchange(fingerprint));
      result = { cases: test.results, connection: await checkSandbox(contract) };
    }
    await tx.query(
      `INSERT INTO private.partner_rehearsal(practice_id,updated_by,version,mapping,checklist,checked_at)
   VALUES($1,$2,$3,$4::jsonb,$5::jsonb,CASE WHEN $6 THEN now() END)
   ON CONFLICT(practice_id) DO UPDATE SET mapping=EXCLUDED.mapping, checklist=EXCLUDED.checklist,version=EXCLUDED.version,
   updated_at=now(),updated_by=EXCLUDED.updated_by,checked_at=EXCLUDED.checked_at`,
      [
        clinic.id,
        actor.userId,
        b.version + 1,
        JSON.stringify(b.mapping),
        JSON.stringify(b.checklist),
        !!result,
      ],
    );
    await log(tx, actor, clinic.id, action);
  }
  const saved = (
    await tx.query(
      'SELECT version,mapping,checklist,checked_at FROM private.partner_rehearsal WHERE practice_id=$1',
      [clinic.id],
    )
  ).rows[0];
  const fields = saved?.mapping ?? defaults;
  const stages = contract
    ? (
        await tx.query(
          `SELECT stage,count(*)::int AS count,
 sum((packet->>'amount')::int)::float8 AS billed,sum(coalesce(paid_cents,0))::float8 AS paid
 FROM private.visit_accounts a WHERE practice_id=$1 AND physician_id=$2 AND kind='claim'
 AND packet->>'partner'=$3 AND packet->>'model'<>'shadow'
 AND NOT EXISTS(SELECT FROM private.visit_accounts x WHERE x.practice_id=a.practice_id AND x.physician_id=a.physician_id
 AND x.note_id=a.note_id AND x.packet->>'corrects'=a.id::text) GROUP BY stage ORDER BY stage`,
          [clinic.id, actor.userId, contract.partner],
        )
      ).rows
    : [];
  return {
    version: saved?.version ?? 0,
    mapping: fields,
    checklist: saved?.checklist ?? { transport: false, privacy: false, receipt: false, corrections: false },
    example: exampleRows(fields),
    configured: !!contract,
    probe: !!healthTarget(contract),
    checkedAt: saved?.checked_at ?? null,
    result,
    stages,
    protocol: contract?.claimProtocol === 'services-v2',
    receipts: !!contract?.statusEndpoint,
    liveFilingEnabled: false,
  };
}
export const operations = [
  'overview',
  'sharing',
  'weekly',
  'capacity',
  'checks',
  'sandbox',
  'sandbox-save',
  'sandbox-test',
];
export async function clinicOperations(
  tx: Executor,
  actor: Actor,
  clinic: Clinic,
  joined: string,
  action: string,
  raw: unknown,
) {
  const ontario =
    clinic.country === 'CA' &&
    ['on', 'ontario', 'ca-on'].includes(clinic.subdivision?.trim().toLowerCase() ?? '');
  const owner = clinic.role === 'owner',
    manager = owner || clinic.role === 'admin';
  const team = { practice: clinic.id, user: actor.userId, owner };
  if (action === 'overview') parse(z.object({}).strict(), raw);
  else {
    const context = parse(practice.strip(), raw);
    if (context.practiceId !== clinic.id) throw new WorkflowError(409, 'The active practice changed.');
  }
  if (action === 'sharing') {
    const b = parse(practice.extend({ scope, enabled: z.boolean() }), raw);
    if (b.enabled && b.scope === 'weekly' && !ontario)
      throw new WorkflowError(403, 'Ontario clinic required.');
    if (b.enabled)
      await tx.query(
        `INSERT INTO private.clinic_review_sharing(practice_id,physician_id,joined_at,scope)
  VALUES($1,$2,$3,$4) ON CONFLICT(practice_id,physician_id,scope) DO UPDATE SET joined_at=EXCLUDED.joined_at,shared_at=now()`,
        [clinic.id, actor.userId, joined, b.scope],
      );
    else
      await tx.query(
        'DELETE FROM private.clinic_review_sharing WHERE practice_id=$1 AND physician_id=$2 AND scope=$3',
        [clinic.id, actor.userId, b.scope],
      );
    await log(tx, actor, clinic.id, b.scope + (b.enabled ? '-shared' : '-private'));
  }
  if (action === 'overview' || action === 'sharing') {
    const shared = (
      await tx.query(
        'SELECT scope FROM private.clinic_review_sharing WHERE practice_id=$1 AND physician_id=$2 AND joined_at=$3',
        [clinic.id, actor.userId, joined],
      )
    ).rows;
    return { ontario, manager, shared: shared.map((s) => s.scope) };
  }
  if (action === 'weekly' && ontario) {
    const b = parse(
      practice.extend({
        weeks: z.int().min(1).max(52),
        through: z.iso
          .date()
          .refine((day) => day >= '1900-01-01')
          .optional(),
      }),
      raw,
    );
    return { weeks: await weeklyRecovery(tx, team, b.weeks, b.through) };
  }
  if (action === 'capacity') {
    parse(practice, raw);
    return capacity(tx, team);
  }
  if (manager && action === 'checks') {
    parse(practice, raw);
    return readiness(tx, clinic, ontario);
  }
  if (manager && ontario && action.startsWith('sandbox')) {
    if (action === 'sandbox') parse(practice, raw);
    return partner(tx, actor, clinic, action, raw);
  }
  throw new WorkflowError(403, 'Unavailable for this clinic or role.');
}
