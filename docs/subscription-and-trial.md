# Subscription, free notes and what an account may do

How a new account becomes a paying one, what it can do at each point on the way, and what the operator has to set up for payment to work. The rule itself is `server/src/billing/access-rule.ts`; everything else asks it.

## What an account may do

| State | Read the chart | Write and sign | New notes | Model calls |
|---|---|---|---|---|
| Subscription paid | yes | yes | yes | yes |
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
| **A subscription that has ended, or one paid for by a different Stripe customer, does not replace the one in use.** | A clinician who cancels and subscribes again has two, and the first one's late events must not overwrite the second. | `subscription-routes.test.ts` |
| **An account that has a subscription is not sold a second.** Changing the plan, or paying what is owed, is done in Stripe's portal. | A second subscription is a second charge every month. | `subscription-routes.test.ts` |
| **A payment is applied when the clinician returns from checkout**, without waiting for the webhook. The session is fetched from Stripe and must name the signed-in account. | The webhook can lag the redirect, and a doctor who has just paid would be looking at "no plan". | `subscription-routes.test.ts` |

## Routes

| Route | Who | What |
|---|---|---|
| `GET /billing/offer` | anyone | The number of free notes on offer. |
| `GET /billing/status` | signed in | Plans and prices, the subscription, this month's usage, what the account may do and why, the trial, whether checkout and the portal are available. |
| `POST /billing/checkout` | signed in | A Stripe Checkout address for the monthly or yearly plan. |
| `POST /billing/checkout/confirm` | signed in | Applies a completed checkout on return. |
| `POST /billing/portal` | signed in | A Stripe customer portal address. |
| `POST /billing/webhook` | Stripe | Signed events. |

## Setting up payment

Nothing below is needed for the free notes. Until it is done, checkout is off and the Subscription screen says payment is not set up yet.

1. In Stripe, create one product with two recurring prices in CAD: 50.00 every month and 500.00 every year.
2. Add a webhook endpoint at `https://<api host>/billing/webhook` for these events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`. Adding `invoice.paid`, `customer.subscription.paused` and `customer.subscription.resumed` is harmless and handled.
3. Turn on the customer portal with its default configuration. Allow customers to update payment methods and cancel; allow switching between the two prices if you want plan changes to be self-service.
4. Set on the API server: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (the endpoint's signing secret), `STRIPE_PRO_MONTHLY_PRICE_ID`, `STRIPE_PRO_YEARLY_PRICE_ID`, and `APP_URL` (where Stripe sends the clinician back to). Do this with test-mode values first.
5. From `server/`, run `npm run billing:check` with `STRIPE_WEBHOOK_URL` set to the endpoint's address. It reads the key, prices, endpoint, portal and database back and creates nothing. `-- --require-live` fails unless the key is a live one.
6. Subscribe with a Stripe test card from a test account and confirm that the Subscription screen shows the plan as active.

A restricted key works in place of the secret key if it can write Checkout Sessions and customer portal sessions and read subscriptions, checkout sessions and prices.

## When a payment is not reflected

- `SELECT event_id, event_type, status, last_error, received_at FROM stripe_webhook_events ORDER BY received_at DESC LIMIT 20;` shows what arrived and what could not be applied.
- `unknown_price`: the subscription is for a price that is not one of the two configured here. Fix the price ids and resend the event from the Stripe dashboard.
- `unknown_user`: the subscription names no account. That happens for a subscription created by hand in the dashboard: set `user_id` in the subscription's metadata to the account's id and resend.
- `conflict`: its Stripe customer or subscription is already recorded against another account.
- Nothing arriving at all: the endpoint's address or signing secret is wrong. Stripe's dashboard shows each delivery and the status this server answered.

## Not done

- Transcription minutes are not counted against a plan. Both plans are unlimited, so nothing is owed here until a limited plan exists.
- Taxes are whatever the Stripe account is set to collect. Nothing here turns Stripe Tax on.
- The record-and-sign functions under `/rpc` do not ask about the plan, as before. An account that can only read can still add an addendum to a note it wrote.
