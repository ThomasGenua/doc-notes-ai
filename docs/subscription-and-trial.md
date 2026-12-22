# Subscription, free notes and what an account may do

How a new account becomes a paying one, what it can do at each point on the way, and what the operator has to set up for payment to work. The rule itself is `server/src/billing/access-rule.ts`; everything else asks it.

## What an account may do

| State | Read the chart | Write and sign | New notes | Model calls |
|---|---|---|---|---|
| Subscription paid | yes | yes | yes | yes |
| A seat on a clinic plan that is paid (or inside its grace period) | yes | yes | yes | yes |
| Renewal failed, inside the grace period | yes | yes | yes | yes |
| Free notes left | yes | yes | yes, until they are used | yes, up to an allowance |
| Free notes used, first 14 days | yes | yes | no | no |
| Free notes used, after 14 days | yes | no | no | no |
| Subscription ended, unpaid past the grace period, or paused | yes | no | no | no |
| Never subscribed, and no free notes on offer (`TRIAL_NOTE_LIMIT=0`) | no | no | no | no |

A platform administrator has full access without a plan.

## Rules

| Rule | Why | Kept by |
|---|---|---|
| **A new account writes its first notes free**, 10 unless `TRIAL_NOTE_LIMIT` says otherwise, with no card. The count is of notes saved, for the life of the account. | A doctor cannot judge a scribe without using it on real visits. | `subscription-routes.test.ts` |
| **When the free notes are used, what was started can still be edited, signed and filed for 14 days.** New notes and model calls stop. | The cap is on notes created. Without the window, the last free note could be created and never signed, leaving a draft in a chart that nobody can complete. | `access-rule.test.ts`, `subscription-routes.test.ts` |
| **An account whose trial or subscription has ended can still read everything it wrote.** | These are a clinician's patient records. Paying is what lets an account write and use the model; reading back what it already wrote is not withheld. Before this, every read was refused. | `subscription-routes.test.ts` |
| **A failed renewal does not stop a subscriber for 7 days** (`BILLING_PAST_DUE_GRACE_DAYS`, counted from the start of the unpaid period; 0 turns it off). The screen says the date. | Stripe marks a subscription past due the minute a card is declined and then retries for days. That minute can fall in the middle of a clinic. | `access-rule.test.ts`, `subscription-routes.test.ts` |
| **A cancelled subscription gets no second trial.** | The free notes are for deciding, once. | `access-rule.test.ts` |
| **Every paid model call asks whether the account may spend on one**, before the disclosure is recorded: the AI functions, transcription and the listening index, the brief, triage, form drafting, chart questions, drafts, research briefs, patient-instruction translation, and the scheduled brief and triage jobs. | None of them asked. Any signed-in account, subscribed or not, could send audio and prompts to the paid gateway. A new model call added without the check fails `ai-gate-coverage.test.ts`. | `ai-gate-coverage.test.ts` |
| **A trial's model calls are counted**, 200 for each free note, and stop at that. | The cap on notes does not bound cost on its own: a draft can be read without ever being saved. | `subscription-routes.test.ts` |
| **The scribe does not start a visit the plan would refuse.** It says why, with a way to the plans. | The server would refuse the transcription once the recording is over and waiting to be sent. | `VoiceNoteGenerator.test.tsx` |
| **A request refused for the plan says so on screen**, and says the action was not carried out. A refused read does not interrupt; a standing notice covers it. | A refused save answers 402, and almost every screen treats a failed request as nothing happening. | `PlanAccessNotices.test.tsx` |
| **Setup ends by saying what the account has**: how many notes are free and the price afterwards, or that a plan is needed. An account that already has a plan is not shown it. | Setup ended in the workspace with nothing said. | `PlanStep.test.tsx` |
| **The public pages state the free notes only when the server offers them**, with the number the server gives (`GET /billing/offer`). | The number is a server setting and can be zero; a page that printed its own would be wrong the day it changed. | — |
| **The account's subscription is only ever written from a subscription fetched from Stripe with the secret key**: never from the browser, and never from the body of a webhook event. | Events arrive more than once and out of order. A "payment failed" delivered after the retry succeeded must not take access away again. | `subscription-routes.test.ts` |
| **A webhook event is applied once.** One that could not be applied is recorded with the reason (`stripe_webhook_events.last_error`) and applied when Stripe sends it again. | Stripe retries, and an operator can resend an event from the dashboard after fixing the cause. | `subscription-routes.test.ts` |
| **A subscription that has ended, is set to end, or is paid for by a different Stripe customer does not replace the one in use.** | A clinician who cancels and subscribes again has two, and the first one's late events must not overwrite the second. One who paid twice and cancels one keeps the other: followed to its end, the cancelled one would have closed a paid account. | `subscription-routes.test.ts` |
| **An account that has a subscription is not sold a second.** Changing the plan, or paying what is owed, is done in Stripe's portal. | A second subscription is a second charge every month. | `subscription-routes.test.ts` |
| **Two paid subscriptions for one thing are reported**, to the person on their return from checkout and to the operator (`duplicate_subscription`). The account or clinic keeps its access. The same purchase started again within half an hour is answered with the checkout page already open, which can be paid once. | Two pages opened before either is paid can both be, and nobody was told: with a second Stripe customer the second payment was ignored in silence, every month. | `subscription-routes.test.ts`, `SubscriptionView.test.tsx` |
| **Deleting an account stops what it pays for.** Before anything is deleted every subscription is set not to renew; if Stripe cannot be told, nothing is deleted. Once the account is gone each is cancelled for good. A deletion that fails puts the renewals back. | The row went and the subscription stayed: the card was charged every month for an account nobody could sign in to, to cancel it. | `account/delete-billing.test.ts` |
| **A payment is applied when the clinician returns from checkout**, without waiting for the webhook. The session is fetched from Stripe and must name the signed-in account. | The webhook can lag the redirect, and a doctor who has just paid would be looking at "no plan". | `subscription-routes.test.ts` |

## Clinic plan

One subscription for a practice, charged per seat (CAD 79.00 per doctor seat per month). A practice is created in setup, from the practice name. The name is optional there and setup is saved once, so a clinician who left it blank names their clinic on the Subscription screen instead (**Your clinic**, `POST /billing/clinic`): it is offered to an account that is in no clinic, while the clinic plan or staff seats are on sale. Colleagues join through **Clinic invitations** on the dashboard (`practice_invitations`, migration 0049). The clinic plan is what the practice pays for (`practice_subscriptions`, migration 0085).

| Rule | Why | Kept by |
|---|---|---|
| **Every active member who is not staff takes a seat**: the owner first, then in the order they joined. The first *seats* of them are covered; the rest keep their own plan or free notes. | Staff do not write notes. A fixed order means adding a member never takes a seat away from someone already covered. | `CLINIC_SEAT_JOIN` in `server/src/billing/access.ts` |
| **A seat comes after the clinician's own paid plan and before a lapsed one.** A clinician who pays for themselves keeps seeing their own subscription; one whose own plan ended can write again by joining a clinic. | Joining a clinic must be enough; a clinic must not hide a plan the clinician still pays for. | `access-rule.test.ts` |
| **A clinic plan behind on payment keeps its seats for the same grace period** (`BILLING_PAST_DUE_GRACE_DAYS`). The members are not told a payment date: it is the owner's to fix. | The same reason as a personal plan; a member cannot act on it. | `access-rule.test.ts` |
| **Only the practice owner buys the plan and changes seats** (in Stripe's portal). An admin sees it. | Billing is the owner's decision. | `subscription-routes.ts` (403 `not_practice_owner`) |
| **A practice that has a clinic plan is not sold a second.** | A second subscription is a second bill. | `subscription-routes.ts` (409 `clinic_already_subscribed`) |
| **The clinic plan is written only from a subscription fetched from Stripe**, by the same webhook and return-from-checkout path as a personal one, with the same rule against a stale or foreign subscription replacing an active one. The practice is the `practice_id` written into the subscription's metadata at checkout. | As for personal plans. | `subscription-sync.ts` |
| **Inviting a clinician past the seats paid for says so** before the invitation is created. It is not refused: the colleague keeps their own plan until a seat is added. | The owner may be about to add a seat. | `clinicPlan.test.ts` |
| **The plan does not share patient charts.** Each clinician's records stay their own. | The same as joining a clinic without a plan. | — |

### Who is in the clinic

The owner and admins see the clinicians under the plan, in the order the seats cover them, once there is more than one (`server/src/billing/clinic-members.ts`, `ClinicianRoster.tsx`).

| Rule | Why | Kept by |
|---|---|---|
| **A clinician who has left is taken out, and their seat passes to the next in line.** They keep their account, charts and notes. They lose the clinic's plan, and the front desk loses their schedule. Restoring puts them at the back of the line. | A departed clinician held a paid seat for good: nothing outside the database could take it back. | `billing/clinic-members.test.ts` |
| **Nobody removes the owner, and an admin changes only providers.** | The same boundary the database draws for signed-in accounts (`guard_practice_role_change`, migration 0052). | `billing/clinic-members.test.ts` |
| **The owner can hand the clinic to one of its clinicians**, after giving their password (and code) again. They become an administrator; the clinic always has exactly one owner. The new owner is told by email. The plan goes on charging the card on file until the new owner changes it in Stripe's portal. | An owner who left, or stopped wanting to run it, had no way out. It is done by the server: the database still lets no signed-in account make an owner, so an invited admin cannot make themself one. | `billing/clinic-members.test.ts`, `ClinicianRoster.test.tsx` |
| **An owner whose clinic has other clinicians hands it over before deleting their account.** A clinic with nobody else but office staff closes with the account: its plan and staff seats are cancelled and the staff lose the front desk. | Otherwise nobody could manage the plan of a clinic that is still working. | `account/delete-billing.test.ts` |
| **A membership goes with its account** (`practice_members_user_id_fkey`, migration 0138). | A deleted receptionist or clinician went on holding a seat that no screen could show. | `account/delete-billing.test.ts` |

## Office staff seats

A seat for each member of a practice's office staff (an admin/assistant seat), CAD 49.00 per seat per month, as a subscription of its own beside the clinic plan (`practice_staff_subscriptions`, migration 0093). A covered seat opens the front desk (`docs/front-desk.md`): the day schedule of each clinician who allows it, booking and changing visits, registering patients. It does not cover notes or the scribe: a staff member's own account keeps whatever plan or free notes it has.

| Rule | Why | Kept by |
|---|---|---|
| **Every active member whose role is staff takes a staff seat**, in the order they joined. The first *seats* of them are covered. | The same fixed order as clinician seats: adding someone never takes a seat from someone already covered. | `seat-rule.test.ts`, `frontdesk/routes.test.ts` |
| **A staff seat is paid, or inside the grace period after a failed renewal** (`BILLING_PAST_DUE_GRACE_DAYS`). Cancelled, unpaid, paused or past the grace period: the front desk stops. | The same payment rule as every other plan. | `seat-rule.test.ts` |
| **Only the practice owner buys staff seats and changes how many** (in Stripe's portal). An admin sees them. | Billing is the owner's decision. | `subscription-routes.ts` (403 `not_practice_owner`) |
| **A practice that has staff seats is not sold a second set.** | A second subscription is a second bill. | `subscription-routes.ts` (409 `staff_seats_already_subscribed`) |
| **A practice has one Stripe customer for its clinic plan and its staff seats.** Checkout for either reuses it, and one portal manages both. | One card, one set of invoices for the clinic. | `subscription-routes.test.ts` |
| **Staff seats are written only from a subscription fetched from Stripe**, by the same path and rules as the clinic plan. | As for every plan. | `subscription-sync.ts` |

## Routes

| Route | Who | What |
|---|---|---|
| `GET /billing/offer` | anyone | The number of free notes on offer. |
| `GET /billing/status` | signed in | Plans and prices, the subscription, this month's usage, what the account may do and why, the trial, whether checkout and the portal are available. |
| `POST /billing/checkout` | signed in | A Stripe Checkout address for the monthly plan (the yearly plan only on a deployment that still sells it). |
| `POST /billing/checkout/confirm` | signed in | Applies a completed checkout on return. `duplicate: true` when there was an active subscription for the same thing already. |
| `POST /billing/portal` | signed in | A Stripe customer portal address. |
| `POST /billing/clinic` | signed in, in no clinic | Creates the clinic `name` names, in the account's country, with the account as its owner. `409 already_in_clinic` for a member of any clinic. |
| `GET /billing/clinic/clinicians` | practice owner or admin | The clinicians (`practiceId`), in the order the seats cover them, then those who have left. |
| `PATCH /billing/clinic/clinicians/:userId` | practice owner or admin | Takes a clinician out (`practiceId`, `active: false`) or restores them; answers with the list. |
| `POST /billing/clinic/clinicians/:userId/owner` | practice owner | Makes that clinician the owner (`practiceId`, `password`, `code`). As few attempts an hour as deleting an account. |
| `POST /billing/clinic/checkout` | practice owner | A Stripe Checkout address for the practice's clinic plan (`practiceId`, `seats` — doctor seats; seats can be changed on Stripe's page). |
| `POST /billing/clinic/portal` | practice owner | Stripe's portal for the clinic plan and the office staff seats: seats, card, cancellation. |
| `POST /billing/clinic/staff/checkout` | practice owner | A Stripe Checkout address for the practice's office staff seats (`practiceId`, `seats` — assistant seats). |
| `POST /billing/webhook` | Stripe | Signed events. |

## Setting up payment

Nothing below is needed for the free notes. Until it is done, checkout is off and the Subscription screen says payment is not set up yet.

1. In Stripe, create one product with a recurring price in CAD: **79.00 every month**. The annual price is no longer sold; leaving `STRIPE_PRO_YEARLY_PRICE_ID` unset is correct. A deployment that still sells annual, or still has annual subscribers whose renewals must keep syncing, keeps that variable set.
2. Add a webhook endpoint at `https://<api host>/billing/webhook` for these events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`. Adding `invoice.paid`, `customer.subscription.paused` and `customer.subscription.resumed` is harmless and handled.
3. Turn on the customer portal with its default configuration. Allow customers to update payment methods and cancel; allow switching between prices only if this deployment still sells the annual one.
4. Set on the API server: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (the endpoint's signing secret), `STRIPE_PRO_MONTHLY_PRICE_ID`, and `APP_URL` (where Stripe sends the clinician back to). `STRIPE_PRO_YEARLY_PRICE_ID` is optional and legacy: leave it unset unless this deployment still sells annual or still has annual subscribers whose renewals must keep syncing. Do this with test-mode values first.
5. From `server/`, run `npm run billing:check` with `STRIPE_WEBHOOK_URL` set to the endpoint's address. It reads the key, prices, endpoint, portal and database back and creates nothing. `-- --require-live` fails unless the key is a live one.
   For the clinic plan (optional; without it the plan is not offered): add a recurring price to the product, **CAD 79.00 every month, per unit** (the quantity is the number of doctor seats), and set `STRIPE_CLINIC_MONTHLY_PRICE_ID`. In the customer portal, allow customers to **update quantities** on that price so owners can add and remove seats. If you charge a different amount, change `gptdoc_plans.amount_cents` for `clinic_monthly` to match (migration 0115 sets it to 7900), because that is what the screens show.
   For office staff seats (optional; without them no staff account reaches the front desk): add a recurring price, **CAD 49.00 every month, per unit**, set `STRIPE_CLINIC_STAFF_MONTHLY_PRICE_ID`, and allow quantity updates on it in the portal. If you charge a different amount, change `gptdoc_plans.amount_cents` for `clinic_staff_monthly` to match (it stays 4900).
6. Subscribe with a Stripe test card from a test account and confirm that the Subscription screen shows the plan as active.

Changing a price in Stripe does not retype an existing subscription: existing subscribers keep the price they signed up at until the subscription itself is changed. Migration 0115 changes what the app *shows* and what new checkout will charge, so create or match the Stripe price and `gptdoc_plans.amount_cents` in the same step.

A restricted key works in place of the secret key if it can write Checkout Sessions and customer portal sessions and read subscriptions, checkout sessions and prices.

## When a payment is not reflected

- `SELECT event_id, event_type, status, last_error, received_at FROM stripe_webhook_events ORDER BY received_at DESC LIMIT 20;` shows what arrived and what could not be applied.
- `unknown_price`: the subscription is for a price that is not one of the two configured here. Fix the price ids and resend the event from the Stripe dashboard.
- `unknown_user`: the subscription names no account. That happens for a subscription created by hand in the dashboard: set `user_id` in the subscription's metadata to the account's id and resend.
- `unknown_practice`: a clinic plan or office staff seats whose metadata names no practice (or one since deleted). Set `practice_id` in the subscription's metadata and resend.
- `conflict`: its Stripe customer or subscription is already recorded against another account.
- `duplicate_subscription`: the account or clinic has two active subscriptions for the same thing, and both will be charged. Cancel one in Stripe, and refund it if it was a mistake.
- Nothing arriving at all: the endpoint's address or signing secret is wrong. Stripe's dashboard shows each delivery and the status this server answered.

## Not done

- Transcription minutes are not counted against a plan. Every plan is unlimited, so nothing is owed here until a limited plan exists.
- Taxes are whatever the Stripe account is set to collect. Nothing here turns Stripe Tax on.
- The record-and-sign functions under `/rpc` do not ask about the plan, as before. An account that can only read can still add an addendum to a note it wrote.
