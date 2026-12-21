# Administrator console

Where the operator sees who has signed up, checks the licence each clinician gave, sees who is subscribed or on free notes and which clinics pay for what, and suspends an account or restores it. One page, `/admin`, for accounts whose `platform_role` is `superadmin`.

Account and billing facts only. No route behind it reads a patient, a note or a transcript.

## Opening it

- Signed in as an administrator, the app's sidebar has **Administrator console** next to Settings. No other account is shown the link.
- Or go to `/admin`. Signed out, it sends you to sign in and brings you back.
- The administrator account is the one `server/scripts/seed-launch-accounts.ts` creates, with the password given in `ADMIN_PASSWORD`. Change it under **Settings** in the console.

To be emailed when a clinician gives a licence number, set `ADMIN_VERIFICATION_RECIPIENTS` to one or more addresses (comma-separated). Outgoing mail has to be set up (`RESEND_API_KEY`). Each account is announced once.

## Sections

| Section | What it shows | What it does |
|---|---|---|
| Dashboard | Sign-ups in the last 7 days, licences waiting, subscribed, clinics paying and the seats they pay for, not subscribed, failed payments, ended subscriptions, suspended. The five newest accounts. Scheduler and Stripe failures. | Opens an account. |
| Accounts | Everyone who signed up, newest first: licence, whether it was checked, plan, last sign-in. Search by name, email or licence number. | Opens an account. |
| Licences | **To review**: waiting, with a number to check. **No number given**: waiting with nothing to check. Also verified, rejected, more information asked, suspended. | Opens an account. |
| Subscriptions | What each account may do, next to what Stripe last reported: status, period end, customer id. | Opens an account. |
| Clinics | Each clinic with its owner, its clinic plan (a seat per doctor) and its office staff seats: paid, failed or ended, how many are used, and who is not covered. Those that pay for something first. | — |
| System | Scheduled jobs and Stripe webhook events, newest first, whether each failed, and why a Stripe event was not applied (the codes in `docs/subscription-and-trial.md`), with what to do about it. | — |
| Audit | Every change made from the console: what, to which account, by whom, and the reason given. | — |
| Settings | — | Changes the administrator's own password. |

An opened account shows the licence number with the college that would have issued it, the plan, the sign-in history, and these actions:

| Action | What happens |
|---|---|
| **Verify licence**, **Ask for more**, **Reject**, **Back to review** | Records the decision, the note and who made it. Does not stop the account and does not write to the clinician. |
| **Suspend account** | The account is signed out everywhere and every request it makes is refused, from the next request. The reason is emailed to the account's address. Nothing it wrote is deleted. |
| **Restore account** | The account can sign in again. Its licence goes back to **To review**. |

## Rules

| Rule | Why | Kept by |
|---|---|---|
| **Every request is decided by the server, for an active administrator, each time.** The role is read from the database on each request, not from the sign-in token. | A removed role or a suspension has to take effect at once, and the page hiding a link keeps nobody out. | `console.test.ts`, `admin-console.spec.ts` |
| **What an account may do is said by the rule that answers its requests** (`billing/access-rule.ts`), on every list. | The console must not say "subscribed" about an account the server is refusing, or "no plan" about one on its free notes. | `console.test.ts`, `adminAccounts.test.ts` |
| **"Verified" is about a licence number.** An account with no number cannot be verified. The number checked is written into the audit record. | A badge that could be given to no number, or that nobody could trace to a number, says nothing. | `console.test.ts` |
| **A clinician who changes a verified number goes back to "To review" by itself**, and the console shows the number that was checked before. | The database does it (`require_reverification_after_credential_change`), so no screen or API can skip it. | `console.test.ts` |
| **Accounts that gave no number are listed and counted apart from the queue.** | The number is optional at setup. Counted together, "to review" would fill with accounts that have nothing to review. | `console.test.ts` |
| **A clinic's office staff are not doctors who gave no licence.** An account with a staff place in a clinic, no clinician's place, no finished clinician setup and no licence number is marked **Office staff**: it is left out of **No number given** and **Not subscribed**, and has no licence to decide on. | Every account's role is "doctor" unless it is an administrator, so each receptionist a clinic added was one more doctor to chase for a licence. | `console.test.ts`, `AdminPortal.test.tsx` |
| **What a clinic pays for is shown under Clinics**, not under an account. Read only: the owner buys and changes seats in Stripe's portal. | A clinic plan and office staff seats belong to the clinic, so the list of accounts showed neither. | `console.test.ts`, `AdminPortal.test.tsx` |
| **The college shown is the province's** (`src/lib/provinces.ts`), unless the clinician named one. The province is read from the account as well as the profile. | Setup asks for a number and a province, saves the province on the account, and never asks for the regulator. | `adminAccounts.test.ts`, `console.test.ts` |
| **Rejecting a licence does not stop an account. Suspending does.** The console says so next to the buttons. | A decision recorded about a licence and the ability to use the product are different things, and the reader must not assume one did the other. | `console.test.ts`, `AdminPortal.test.tsx` |
| **A suspension needs a reason**, takes effect on the account's next request, and is emailed to the clinician. | They are told why and by whom to ask, and the reason is on the record. | `console.test.ts`, `admin-console.spec.ts` |
| **An administrator cannot suspend their own account or another administrator's.** | The console could otherwise be locked from the inside. | `console.test.ts` |
| **A decision needs a note.** A request the server cannot read is answered as the caller's mistake (400), not as a server failure. | The note is what the next reader of the record has to go on. | `console.test.ts`, `AdminPortal.test.tsx` |
| **Every change is written to `platform_audit_events`**, with the account it was made to. | Who suspended whom, and why, has to be answerable later. | `console.test.ts` |
| **The mail about a new licence carries no licence number.** It points to the console. | A licence is read behind a sign-in, not in a forwarded mailbox. | `console.test.ts` |
| **An account's detail is named columns**, never the account's whole metadata. | Whatever a sign-in provider put in that column is not the operator's to read by accident. | `console.test.ts` |
| **A console left alone signs itself out**, after a two-minute warning, at the account's own timeout (Security settings), and its sign-in comes back to the console. | Accounts, licence numbers and the audit record stay on screen otherwise, signed in, on whatever computer it was opened on. | `IdleSignOut.test.tsx`, `AdminPortal.test.tsx`, `signOutDestination.test.ts` |

## Not switched on

These are written and tested (`preparedPlatformAdminRoutes` in `server/src/platform/routes.ts`) and the running server does not serve them.

| Not served | Why |
|---|---|
| Changing an account's role, creating another administrator | One administrator is the owner. A second way to make administrators is a second way for a stolen session to make one. |
| Organizations (creating, or clearing) | A clinician makes their own clinic. The console only reads them, under **Clinics**. |
| OSCAR integrations | OSCAR filing is not switched on. |
| `POST /admin/organizations/clear` | It deletes every practice and membership in one request. It must not be mounted as it stands. |

The console is in English. It has one reader and is not part of the clinician's interface that the catalogs translate.

## Deployment

The production web server serves the application only at the addresses it lists (`deploy/nginx-frontend.conf`). `/admin` is listed; the section is a query string, so no other address is needed.
