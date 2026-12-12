import type Stripe from 'stripe';
import { z } from 'zod';
import type { CodingJurisdiction } from '../ai/codingJurisdiction.js';

const metadata = z.union([
  z.object({user_id:z.uuid()}).strict(),
  z.object({practice_id:z.uuid(), purchased_by:z.uuid()}).strict(),
]);
const quantity = z.number().int().positive();
const checkout = z.object({
  mode:z.literal('subscription'), currency:z.literal('usd'), client_reference_id:z.uuid(), metadata,
  customer:z.string().regex(/^cus_[a-zA-Z0-9]+$/).optional(), customer_email:z.email().optional(),
  line_items:z.array(z.object({price:z.string().regex(/^price_[a-zA-Z0-9_]+$/),quantity,
    adjustable_quantity:z.object({enabled:z.literal(true),minimum:z.literal(1),maximum:z.literal(500)}).strict().optional(),
  }).strict()).length(1),
  subscription_data:z.object({metadata}).strict(), success_url:z.string(), cancel_url:z.string(),
}).strict();

export function checkoutPayload(country: CodingJurisdiction, input: Stripe.Checkout.SessionCreateParams,
  returnUrl: (outcome:'success'|'cancelled') => string): Stripe.Checkout.SessionCreateParams {
  if (country === 'CA' || country === 'GB') return input;
  const parsed = checkout.safeParse(input);
  if (!parsed.success || input.success_url !== returnUrl('success') + '&session_id={CHECKOUT_SESSION_ID}' ||
      input.cancel_url !== returnUrl('cancelled')) throw new Error('US subscription checkout permits account billing fields only.');
  return input;
}

export function portalPayload(country: CodingJurisdiction, input: Stripe.BillingPortal.SessionCreateParams, returnUrl:string) {
  if (country === 'CA' || country === 'GB') return input;
  const parsed=z.object({customer:z.string().regex(/^cus_[a-zA-Z0-9]+$/),return_url:z.literal(returnUrl)}).strict().safeParse(input);
  if (!parsed.success) throw new Error('US billing portal permits account billing fields only.');
  return parsed.data;
}
