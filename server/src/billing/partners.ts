import { channelLedger, manageChannel } from './channel-operations.js';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Express } from 'express';
import { adminPool, type Executor } from '../db.js';
import { authenticate, limiter } from '../middleware.js';

const endpoint = z.url().refine((s) => {
  const u = new URL(s);
  return u.protocol === 'https:' && !u.username && !u.password && !u.hash && !u.search;
});
const key = z.string().regex(/^PARTNER_[A-Z0-9_]+$/);
const partner = z
  .object({
    code: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
    name: z.string().trim().min(1).max(70),
    managers: z.array(z.uuid()).default([]),
    basisPoints: z.int().min(0).max(10000),
    oidc: z
      .object({
        issuer: endpoint,
        authorize: endpoint,
        token: endpoint,
        keys: endpoint,
        clientId: z.string().min(1),
        secretEnv: key,
        identities: z.array(z.object({ subject: z.string().min(1), userId: z.uuid() })),
      })
      .strict()
      .optional(),
    clinics: z
      .array(
        z
          .object({
            practiceId: z.uuid(),
            approval: z.string().trim().min(1),
            reportsApproved:z.boolean().optional(),
            account: z.string().trim().min(1).max(100),
            issuerKey: z.string().min(30),
            claimProtocol: z.literal('services-v2').optional(),
            endpoint: endpoint.optional(),
            statusEndpoint: endpoint.optional(),
            tokenEnv: key.optional(),
            billingStaff: z.array(z.uuid()).default([]),
            rules: z
              .array(
                z
                  .object({
                    from: z.iso.date(),
                    through: z.iso.date(),
                    source: z.string().trim().min(1).max(240),
                    initial: z.object({
                      unit: z.enum(['days', 'months']),
                      value: z.int().positive().max(365),
                    }),
                    resubmitDays: z.int().positive().max(365).optional(),
                    codes: z
                      .array(
                        z.object({
                          code: z.string().regex(/^[A-Z]\d{3}[A-Z]$/),
                          requirements: z.array(z.string().trim().min(1).max(250)).max(20),
                        }),
                      )
                      .max(10000),
                    rejections: z.record(z.string(), z.string().max(350)).default({}),
                  })
                  .strict(),
              )
              .default([]),
          })
          .strict()
          .refine(
            (c) =>
              !c.statusEndpoint ||
              (!!c.endpoint &&
                !!c.tokenEnv &&
                new URL(c.statusEndpoint).origin === new URL(c.endpoint).origin &&
                new URL(c.statusEndpoint).pathname !== new URL(c.endpoint).pathname),
            'Status requires a separate path on the configured partner origin.',
          ),
      )
      .default([]),
  })
  .strict();
export type Channel = z.output<typeof partner>;
export async function channels(): Promise<Channel[]> {
  const file = process.env.CLINIC_PARTNERS_FILE;
  if (!file) return [];
  const rows = z
    .array(partner)
    .max(200)
    .parse(JSON.parse(await readFile(file, 'utf8')));
  const clinics = rows.flatMap((p) => p.clinics.map((c) => c.practiceId));
  if (new Set(rows.map((p) => p.code)).size !== rows.length || new Set(clinics).size !== clinics.length)
    throw new Error('Non-unique partner configuration');
  return rows;
}
export async function enrolPartner(tx: Executor, userId: string, code: unknown) {
  if (typeof code !== 'string' || !code) return;
  const p = (await channels()).find((row) => row.code === code);
  if (p && !p.managers.includes(userId))
    await tx.query(
      'INSERT INTO private.channel_referrals(user_id,partner,basis_points) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [userId, p.code, p.basisPoints],
    );
}

// Software revenue only. Attribute each recurring paid invoice once, to its actual subscriber.
export async function recordEarning(
  tx: Executor,
  subscription: string,
  invoice: string,
  currency: string,
  cents: number,
  paidAt: number,
  renewal: boolean | null = null,
) {
  if (
    !Number.isSafeInteger(cents) ||
    cents <= 0 ||
    !Number.isSafeInteger(paidAt) ||
    !invoice ||
    !/^[a-z]{3}$/.test(currency)
  )
    return;
  await tx.query(
    `WITH subscriber AS (
 SELECT user_id FROM public.gptdoc_subscriptions WHERE stripe_subscription_id=$1
 UNION SELECT purchased_by FROM public.practice_subscriptions WHERE stripe_subscription_id=$1
 UNION SELECT purchased_by FROM public.practice_staff_subscriptions WHERE stripe_subscription_id=$1)
 INSERT INTO private.channel_earnings(invoice_id,subscription_id,partner,basis_points,gross_cents,commission_cents,currency,paid_on,renewal)
 SELECT $2,$1,r.partner,r.basis_points,$3::bigint,round($3::numeric*r.basis_points/10000),upper($4),(to_timestamp($5) AT TIME ZONE 'UTC')::date,$6
 FROM private.channel_referrals r JOIN subscriber s USING(user_id)
 WHERE (SELECT count(*) FROM subscriber)=1 AND r.created_at<to_timestamp($5)+interval '1 second'
 ON CONFLICT(invoice_id) DO NOTHING`,
    [subscription, invoice, cents, currency, paidAt, renewal],
  );
}

const progress = z
  .object({
    partner: z.string(),
    practiceId: z.uuid(),
    stage: z.enum(['registered', 'training', 'pilot', 'launched', 'paused']),
    version: z.int().nonnegative(),
  })
  .strict();
export async function onboarding(tx: Executor, userId: string, input: unknown) {
  const result = progress.safeParse(input);
  if (!result.success) return 400;
  const b = result.data;
  const channel = (await channels()).find(
    (p) =>
      p.code === b.partner &&
      p.managers.includes(userId) &&
      p.clinics.some((c) => c.practiceId === b.practiceId),
  );
  if (!channel) return 403;
  const params = [b.partner, b.practiceId, b.stage, userId];
  const changed =
    b.version === 0
      ? await tx.query(
          `INSERT INTO private.channel_onboarding(partner,practice_id,stage,changed_by,version)
   SELECT $1,id,$3,$4,1 FROM public.practices WHERE id=$2 ON CONFLICT DO NOTHING`,
          params,
        )
      : await tx.query(
          `UPDATE private.channel_onboarding SET stage=$3,changed_by=$4,changed_at=now(),version=version+1
    WHERE partner=$1 AND practice_id=$2 AND version=$5`,
          [...params, b.version],
        );
  return changed.rowCount ? 200 : 409;
}
export async function partnerPerformance(tx: Executor, p: Channel) {
  const clinics = (
    await tx.query(
      `SELECT c.id,c.name,coalesce(o.stage,'registered') AS stage,coalesce(o.version,0) AS version,o.changed_at AS changed
   FROM public.practices c LEFT JOIN private.channel_onboarding o ON o.practice_id=c.id AND o.partner=$1
   WHERE c.id=ANY($2::uuid[]) ORDER BY c.name,c.id`,
      [p.code, p.clinics.map((c) => c.practiceId)],
    )
  ).rows;
  const authorized = p.clinics.filter((c) => c.reportsApproved === true);
  const reports = authorized.length
    ? (
        await tx.query(
          `WITH permitted AS (
 SELECT * FROM unnest($2::uuid[],$3::text[]) AS destinations(site,account)
 ), series AS (
 SELECT a.id,a.practice_id,a.physician_id,a.note_id,a.stage,a.correction_due,a.paid_cents,(a.packet->>'amount')::int AS fee,
 a.packet->>'corrects' AS replaces,substr(a.packet->>'day',1,7) AS month
 FROM private.visit_accounts a JOIN permitted p ON a.practice_id=p.site AND a.packet->>'account'=p.account
 WHERE a.kind='claim' AND a.packet->>'model'='fee' AND a.packet->>'partner'=$1 AND a.revision>0
 AND (a.packet->>'day')::date BETWEEN (date_trunc('month',public.clinic_today())-interval '11 months')::date AND public.clinic_today()
 ), current AS (
 SELECT a.*,old.paid_cents AS baseline FROM series a LEFT JOIN series old ON old.id::text=a.replaces
 AND old.practice_id=a.practice_id AND old.physician_id=a.physician_id AND old.note_id=a.note_id AND old.stage='rejected'
 WHERE NOT EXISTS(SELECT FROM series x WHERE x.replaces=a.id::text AND x.practice_id=a.practice_id AND x.note_id=a.note_id AND x.physician_id=a.physician_id)
 )
 SELECT practice_id,month,count(*)::int AS claims,
 count(*) FILTER(WHERE stage='rejected')::int AS rejected,
 count(*) FILTER(WHERE baseline IS NOT NULL)::int AS corrected,
 count(*) FILTER(WHERE stage='rejected' AND correction_due<=public.clinic_today()+7)::int AS due,
 coalesce(sum(paid_cents),0)::text AS paid,
 coalesce(sum(greatest(0,least(fee,paid_cents)-baseline)) FILTER(WHERE baseline IS NOT NULL AND stage IN ('paid','adjusted')),0)::text AS gain
 FROM current GROUP BY practice_id,month HAVING count(*)>=5 ORDER BY month DESC`,
          [p.code, authorized.map((c) => c.practiceId), authorized.map((c) => c.account)],
        )
      ).rows
    : [];
  const periods = (
    await tx.query(
      `SELECT to_char(paid_on,'YYYY-MM') AS month,currency,count(*)::int AS invoices,
   count(DISTINCT subscription_id)::int AS subscriptions,count(*) FILTER(WHERE renewal)::int AS renewals,
   count(*) FILTER(WHERE renewal IS NULL)::int AS unclassified,sum(gross_cents)::text AS gross,sum(commission_cents)::text AS commission
   FROM private.channel_earnings WHERE partner=$1 GROUP BY 1,2 ORDER BY 1 DESC,2`,
      [p.code],
    )
  ).rows;
  const counts = (
    await tx.query<{ paid: number; active: number; upcoming: number }>(
      `WITH paid AS (SELECT DISTINCT subscription_id FROM private.channel_earnings WHERE partner=$1),
   subscriptions AS (SELECT stripe_subscription_id AS id,status,current_period_end,cancel_at_period_end FROM public.gptdoc_subscriptions
   UNION SELECT stripe_subscription_id,status,current_period_end,cancel_at_period_end FROM public.practice_subscriptions
   UNION SELECT stripe_subscription_id,status,current_period_end,cancel_at_period_end FROM public.practice_staff_subscriptions)
   SELECT count(DISTINCT subscription_id)::int AS paid,count(DISTINCT id) FILTER(WHERE status='active' AND current_period_end>now())::int AS active,
   count(DISTINCT id) FILTER(WHERE status='active' AND NOT cancel_at_period_end AND current_period_end>now() AND current_period_end<=now()+interval '30 days')::int AS upcoming
   FROM paid LEFT JOIN subscriptions ON subscriptions.id=paid.subscription_id`,
      [p.code],
    )
  ).rows[0];
  return {
    ...counts,
    ...(await channelLedger(tx, p.code)),
    clinics: clinics.map((row) => {
      const contract = p.clinics.find((c) => c.practiceId === row.id);
      return {
        ...row,
        ...(contract?.reportsApproved?{months:reports.filter(r=>r.practice_id===row.id).map(r=>({month:r.month,claims:r.claims,rejected:r.rejected,corrected:r.corrected,paid:r.paid,gain:r.gain,due:r.due}))}:{}),
        services: contract?.claimProtocol === 'services-v2',
        statusUpdates: !!contract?.statusEndpoint,
        staffCount: contract?.billingStaff.length ?? 0,
      };
    }),
    periods,
  };
}

export function channelRoutes(app: Express) {
  app.get('/partners/channel/:code', limiter(60, 60000), async (req, res) => {
    const p = (await channels()).find((p) => p.code === req.params.code);
    if (!p) return res.sendStatus(404);
    return res.json({ name: p.name, code: p.code, sso: !!p.oidc && !!process.env[p.oidc.secretEnv] });
  });
  app.post('/partners/operations', authenticate, limiter(30, 60000), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const status = await manageChannel(adminPool, req.actor.userId, await channels(), req.body);
    if (status !== 200) return res.sendStatus(status);
    return res.json({ saved: true });
  });
  app.post('/partners/onboarding', authenticate, limiter(30, 60000), async (req, res) => {
    const status = await onboarding(adminPool, req.actor.userId, req.body);
    if (status !== 200) return res.sendStatus(status);
    return res.json({ saved: true });
  });
  app.get('/partners/statements', authenticate, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const statements = [];
    for (const p of (await channels()).filter((p) => p.managers.includes(req.actor.userId))) {
      const registrations = (
        await adminPool.query(
          `SELECT count(*)::int AS total,count(u.email_confirmed_at)::int AS verified FROM private.channel_referrals r JOIN public.users u ON u.id=r.user_id WHERE r.partner=$1`,
          [p.code],
        )
      ).rows[0];
      statements.push({
        code: p.code,
        name: p.name,
        ...registrations,
        ...(await partnerPerformance(adminPool, p)),
      });
    }
    res.json({ statements });
  });
}
