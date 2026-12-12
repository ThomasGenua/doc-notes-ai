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
            account: z.string().trim().min(1).max(100),
            issuerKey: z.string().min(30),
            endpoint: endpoint.optional(),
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
          .strict(),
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
 INSERT INTO private.channel_earnings(invoice_id,subscription_id,partner,basis_points,gross_cents,commission_cents,currency,paid_on)
 SELECT $2,$1,r.partner,r.basis_points,$3::bigint,round($3::numeric*r.basis_points/10000),upper($4),(to_timestamp($5) AT TIME ZONE 'UTC')::date
 FROM private.channel_referrals r JOIN subscriber s USING(user_id)
 WHERE (SELECT count(*) FROM subscriber)=1 AND r.created_at<to_timestamp($5)+interval '1 second'
 ON CONFLICT(invoice_id) DO NOTHING`,
    [subscription, invoice, cents, currency, paidAt],
  );
}

export function channelRoutes(app: Express) {
  app.get('/partners/channel/:code', limiter(60, 60000), async (req, res) => {
    const p = (await channels()).find((p) => p.code === req.params.code);
    if (!p) return res.sendStatus(404);
    return res.json({ name: p.name, code: p.code, sso: !!p.oidc && !!process.env[p.oidc.secretEnv] });
  });
  app.get('/partners/statements', authenticate, async (req, res) => {
    const statements = [];
    for (const p of (await channels()).filter((p) => p.managers.includes(req.actor.userId))) {
      const registrations = (
        await adminPool.query(
          `SELECT count(*)::int AS total,count(u.email_confirmed_at)::int AS verified FROM private.channel_referrals r JOIN public.users u ON u.id=r.user_id WHERE r.partner=$1`,
          [p.code],
        )
      ).rows[0];
      const periods = (
        await adminPool.query(
          `SELECT to_char(paid_on,'YYYY-MM') AS month,currency,count(*)::int AS invoices,
    count(DISTINCT subscription_id)::int AS subscriptions,sum(gross_cents)::text AS gross,sum(commission_cents)::text AS commission
    FROM private.channel_earnings WHERE partner=$1 GROUP BY 1,2 ORDER BY 1 DESC,2`,
          [p.code],
        )
      ).rows;
      statements.push({ code: p.code, name: p.name, ...registrations, periods });
    }
    res.json({ statements });
  });
}
