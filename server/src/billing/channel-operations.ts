import { z } from 'zod';
import type { Executor } from '../db.js';

const ref = (prefix: string) =>
  z
    .string()
    .regex(new RegExp('^' + prefix + '-[A-Z0-9]{4,16}$'))
    .refine((v) => !/\d{10}/.test(v));
const common = z.object({
  partner: z.string().min(2).max(40),
  version: z.int().min(0).max(2000000000),
  confirmed: z.literal(true),
});
const cents = z.int().min(0).max(9999999999);
const input = z.discriminatedUnion('kind', [
  common
    .extend({
      kind: z.literal('lead'),
      lead: ref('L'),
      stage: z.enum(['new', 'meeting', 'sandbox', 'pilot', 'won', 'lost']),
      nextContact: z.iso.date().nullable(),
    })
    .strict(),
  common
    .extend({
      kind: z.literal('settlement'),
      month: z.string().regex(/^20\d{2}-(0[1-9]|1[012])$/),
      currency: z.string().regex(/^[A-Z]{3}$/),
      reference: ref('S'),
      invoices: z.int().positive(),
      commission: cents,
      deductions: cents,
      received: cents,
    })
    .strict(),
]);

// Manager-only, append-only records. No leads or reconciliation entries change clinical access,
// subscription attribution, charge a customer, or initiate a commission payout.
export async function manageChannel(
  tx: Executor,
  user: string,
  authorized: readonly { code: string; managers: string[] }[],
  raw: unknown,
) {
  const request = input.safeParse(raw);
  if (!request.success) return 400;
  const b = request.data;
  if (!authorized.some((p) => p.code === b.partner && p.managers.includes(user))) return 403;
  if (b.kind === 'lead') {
    if (
      (b.version === 0) !== (b.stage === 'new') ||
      ['won', 'lost'].includes(b.stage) !== (b.nextContact === null)
    )
      return 400;
    const result = await tx.query(
      `INSERT INTO private.partner_leads(partner,lead,stage,next_contact,changed_by,version)
    SELECT $1,$2,$3,$4::date,$5,$6::int+1
    WHERE $6=coalesce((SELECT max(version) FROM private.partner_leads WHERE partner=$1 AND lead=$2),0)
    AND ($4::date IS NULL OR $4::date BETWEEN current_date AND current_date+730)
    ON CONFLICT DO NOTHING`,
      [b.partner, b.lead, b.stage, b.nextContact, user, b.version],
    );
    return result.rowCount ? 200 : 409;
  }
  if (b.deductions > b.commission) return 400;
  // Recount invoices and commissions when accepting the review. Later invoice events
  // make the comparison stale and require another version.
  const result = await tx.query(
    `INSERT INTO private.partner_settlements(partner,period,currency,version,invoices,commission,deductions,received,reference,checked_by)
  SELECT $1,$2::date,$3,$4::int+1,$5::int,$6::bigint,$7,$8,$9,$10
  WHERE $4=coalesce((SELECT max(version) FROM private.partner_settlements WHERE partner=$1 AND period=$2 AND currency=$3),0)
   AND $2::date<date_trunc('month',now() AT TIME ZONE 'UTC')
   AND EXISTS (SELECT FROM private.channel_earnings
     WHERE partner=$1 AND paid_on>=$2::date AND paid_on<$2::date+interval '1 month' AND currency=$3
     HAVING count(*)=$5::int AND sum(commission_cents)=$6::bigint)
  ON CONFLICT DO NOTHING`,
    [
      b.partner,
      b.month + '-01',
      b.currency,
      b.version,
      b.invoices,
      b.commission,
      b.deductions,
      b.received,
      b.reference,
      user,
    ],
  );
  return result.rowCount ? 200 : 409;
}

export async function channelLedger(tx: Executor, code: string) {
  const leads = (
    await tx.query<{
      lead: string;
      version: number;
      stage: string;
      nextContact: string | null;
      overdue: boolean | null;
    }>(
      `WITH latest AS (
 SELECT DISTINCT ON(lead) lead,version,stage,next_contact AS "nextContact",next_contact<current_date AS overdue
 FROM private.partner_leads WHERE partner=$1 ORDER BY lead,version DESC)
 SELECT * FROM latest ORDER BY "nextContact" NULLS LAST,lead`,
      [code],
    )
  ).rows;
  const settlements = (
    await tx.query<{
      month: string;
      currency: string;
      version: number;
      invoices: number;
      commission: string;
      deductions: string;
      received: string;
      reference: string;
    }>(
      `SELECT DISTINCT ON(period,currency) to_char(period,'YYYY-MM') AS month,currency,
 version,invoices,commission::text,deductions::text,received::text,reference
 FROM private.partner_settlements WHERE partner=$1 ORDER BY period DESC,currency,version DESC`,
      [code],
    )
  ).rows;
  return { leads, settlements };
}
