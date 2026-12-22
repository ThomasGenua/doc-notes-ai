import type Stripe from 'stripe';
import { adminPool, type Executor } from '../db.js';
import { isManageableSubscriptionStatus } from './plans.js';
import { isMissing, stripe, stripeFailure } from './stripe.js';

/**
 * What an account pays for, stopped when the account is deleted
 * (account/delete.ts).
 *
 * Deleting an account removed its subscription's row here and left the
 * subscription running at Stripe: the card went on being charged every month
 * for an account nobody could sign in to, to cancel it. The same went for the
 * plan and the office staff seats of a clinic whose only clinician had gone.
 *
 * Stripe is not part of the database transaction, so it is done in two steps,
 * in the order that leaves nothing worse than before if either fails:
 *
 *   1. before anything is deleted, every subscription is set not to renew. If
 *      that cannot be done, nothing is deleted and the person is told;
 *   2. once the account is gone, each is cancelled for good. If that fails, it
 *      ends by itself at the end of the period already paid for.
 *
 * A deletion that fails between the two puts the renewals back.
 */

/** A clinic this account owns, alone, and who else is in it. */
export interface OwnedClinic {
  id: string;
  name: string;
  /** Its other clinicians. While there are any, the clinic has to be handed over first. */
  clinicians: number;
  /** Its office staff, whose front desk closes with the clinic. */
  staff: number;
}

export async function ownedClinics(userId: string, executor: Executor = adminPool): Promise<OwnedClinic[]> {
  const { rows } = await executor.query<OwnedClinic>(
    `SELECT p.id, p.name,
            count(o.id) FILTER (WHERE o.role <> 'staff')::int AS clinicians,
            count(o.id) FILTER (WHERE o.role = 'staff')::int AS staff
       FROM public.practice_members m
       JOIN public.practices p ON p.id = m.practice_id
       LEFT JOIN public.practice_members o ON o.practice_id = m.practice_id AND o.is_active AND o.user_id <> m.user_id
      WHERE m.user_id = $1 AND m.is_active AND m.role = 'owner'
        AND NOT EXISTS (SELECT 1 FROM public.practice_members co
                         WHERE co.practice_id = m.practice_id AND co.is_active AND co.role = 'owner' AND co.user_id <> m.user_id)
      GROUP BY p.id, p.name
      ORDER BY p.name, p.id`,
    [userId],
  );
  return rows;
}

interface OnFile {
  stripe_subscription_id: string | null;
  stripe_customer_id: string | null;
  status: string;
}

/** The subscriptions recorded for the account itself and for the clinics that close with it. */
async function onFile(userId: string, clinicIds: readonly string[]): Promise<OnFile[]> {
  const { rows } = await adminPool.query<OnFile>(
    `SELECT stripe_subscription_id, stripe_customer_id, status FROM public.gptdoc_subscriptions WHERE user_id = $1
     UNION ALL
     SELECT stripe_subscription_id, stripe_customer_id, status FROM public.practice_subscriptions WHERE practice_id = ANY($2::uuid[])
     UNION ALL
     SELECT stripe_subscription_id, stripe_customer_id, status FROM public.practice_staff_subscriptions WHERE practice_id = ANY($2::uuid[])`,
    [userId, clinicIds],
  );
  return rows;
}

const mayBeCharged = (row: OnFile) => row.stripe_subscription_id !== null && isManageableSubscriptionStatus(row.status);

/** Whether deleting the account stops a payment. */
export async function paysForSomething(userId: string, clinicIds: readonly string[]): Promise<boolean> {
  return (await onFile(userId, clinicIds)).some(mayBeCharged);
}

/** Thrown when Stripe could not be told to stop. The message is a code, never Stripe's own words. */
export class BillingNotStopped extends Error {}

export interface ClosingBilling {
  /** Everything to cancel once the account is gone. */
  subscriptions: string[];
  /** Those that would have renewed, to put back if the account is not deleted after all. */
  renewing: string[];
}

/** Every subscription Stripe could still charge for. */
async function running(client: Stripe, rows: readonly OnFile[], clinicIds: readonly string[]): Promise<Stripe.Subscription[]> {
  const found = new Map<string, Stripe.Subscription>();
  // By customer and not only the one on file: somebody who paid twice has two
  // (subscription-sync.ts, duplicate_subscription), and both are charged.
  for (const customer of new Set(rows.map((row) => row.stripe_customer_id))) {
    if (!customer) continue;
    try {
      const { data } = await client.subscriptions.list({ customer, limit: 100 });
      for (const subscription of data) {
        const clinic = subscription.metadata?.['practice_id'];
        // Another clinic's, on a customer an operator merged: not this account's to stop.
        if (clinic && !clinicIds.includes(clinic)) continue;
        found.set(subscription.id, subscription);
      }
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  for (const { stripe_subscription_id: id } of rows) {
    if (!id || found.has(id)) continue;
    try {
      found.set(id, await client.subscriptions.retrieve(id));
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  return [...found.values()].filter(({ status }) => status !== 'canceled' && status !== 'incomplete_expired');
}

/** Step 1. Throws BillingNotStopped, with everything as it was, when Stripe cannot be told. */
export async function stopRenewals(userId: string, clinicIds: readonly string[]): Promise<ClosingBilling> {
  const closing: ClosingBilling = { subscriptions: [], renewing: [] };
  const rows = (await onFile(userId, clinicIds)).filter((row) => row.stripe_subscription_id || row.stripe_customer_id);
  if (rows.length === 0) return closing;
  const client = stripe();
  if (!client) {
    if (rows.some(mayBeCharged)) throw new BillingNotStopped('stripe_not_configured');
    return closing;
  }
  try {
    for (const subscription of await running(client, rows, clinicIds)) {
      closing.subscriptions.push(subscription.id);
      // One whose first payment never went through cannot be set to end, and
      // is not charged again either. It is cancelled with the rest.
      if (subscription.cancel_at_period_end || subscription.status === 'incomplete') continue;
      await client.subscriptions.update(subscription.id, { cancel_at_period_end: true });
      closing.renewing.push(subscription.id);
    }
  } catch (error) {
    await renewAgain(closing);
    throw new BillingNotStopped(stripeFailure(error), { cause: error });
  }
  return closing;
}

/** Puts the renewals back when the account was not deleted. Answers with those that could not be. */
export async function renewAgain(closing: ClosingBilling): Promise<string[]> {
  return tryEach(closing.renewing, (client, id) => client.subscriptions.update(id, { cancel_at_period_end: false }));
}

/** Step 2, once the account is gone. Answers with those left to end by themselves. */
export async function endSubscriptions(closing: ClosingBilling): Promise<string[]> {
  return tryEach(closing.subscriptions, (client, id) => client.subscriptions.cancel(id));
}

/** One failing does not keep the others from being tried. */
async function tryEach(ids: readonly string[], act: (client: Stripe, id: string) => Promise<unknown>): Promise<string[]> {
  const client = stripe();
  if (!client) return [...ids];
  const failed: string[] = [];
  for (const id of ids) {
    try {
      await act(client, id);
    } catch (error) {
      if (!isMissing(error)) failed.push(id);
    }
  }
  return failed;
}

/**
 * Ends the office staff memberships of the clinics that close with this
 * account, inside its deletion. They keep their own accounts; the front desk
 * they worked at has no clinician left. Recorded in the owner's audit log,
 * which outlives the account.
 */
export async function closeClinics(tx: Executor, userId: string, clinicIds: readonly string[]): Promise<void> {
  if (clinicIds.length === 0) return;
  const { rows } = await tx.query<{ practice_id: string; user_id: string }>(
    `UPDATE public.practice_members SET is_active = false, updated_at = now()
      WHERE practice_id = ANY($1::uuid[]) AND role = 'staff' AND is_active
      RETURNING practice_id, user_id`,
    [clinicIds],
  );
  for (const clinicId of clinicIds) {
    await tx.query(
      `INSERT INTO public.audit_logs (physician_id, actor_id, action, table_name, new_values)
       VALUES ($1, $1, 'update', 'practice_members', $2::jsonb)`,
      [userId, JSON.stringify({
        practice_id: clinicId,
        closed_with_owner_account: true,
        office_staff_ended: rows.filter((row) => row.practice_id === clinicId).map((row) => row.user_id),
      })],
    );
  }
}
