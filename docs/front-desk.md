# Front desk

### Fill a cancellation

In **Book visit**, find and select the patient, then open **Short-notice list**. Record permission to call, the visit type and length, clinic-local date range and morning/afternoon preference. You can close the booking dialog without booking. Reopen the same patient's preferences to withdraw consent. Existing waitlist entries are **not** permission to call. Staff cannot see waitlist notes.

On a future cancelled visit, **Fill this cancellation** lists matching patients in enrollment order. **Hold for my call** reserves the opening for that receptionist for up to ten minutes (never beyond the visit start), then reveals the callback number. Call manually. Record no answer, decline or release without calling. A no-answer or decline does not remove the patient from other openings. No message is sent automatically. Only **Patient accepts — book this slot** creates a replacement appointment; wait for confirmation before promising the slot. The cancelled original remains unchanged.

The seat and clinician's permission are rechecked on every action. The schedule write lock covers ordinary booking and rescheduling too. Acceptance, the actual appointment and the waitlist update commit together, and a lost reply can be retried without a second appointment. Apply standalone migration `0116_short_notice_cancellations.sql` before deploying the API/UI together.

See [callback history and saved follow-up routines](./clinic-callbacks-and-shortcuts.md) for booking-request calls, responsibilities and dates.

What a clinic's office staff can do with a paid seat: run the schedules of the clinicians who allow it. One page, `/front-desk`, for an account that is staff in a practice whose office staff seat covers it.

This is the one deliberate exception to solo-clinician charts (`docs/deployment.md`). It is narrow on purpose.

## What staff can and cannot do

| Can | Cannot |
|---|---|
| See the day's visits of each clinician who allowed it: time, patient name, visit type, length, status | Open a note, a recording, a transcript, a prescription or a result |
| Book a visit for one of that clinician's patients | See allergies, history, medications, or the notes on a visit |
| Confirm, check in, reschedule, mark a no-show, or cancel a visit before it starts; cancel one after check-in if the patient leaves | Change a visit once the clinician has it (in the room onwards), or anything after it ended |
| Find a patient by name (accents, apostrophes and hyphens do not matter), date of birth or health card number | List a clinician's patients without searching |
| Register a patient: name, date of birth, phone, email, health card. Somebody who may already be on the list is shown first | Change a patient's name or date of birth |
| Correct a patient's phone, email, address and health card | Reach a clinician who has not allowed it, or another practice |

## Who decides

| Who | Decides | Where |
|---|---|---|
| Practice owner | How many staff seats to pay for, at CAD 49 per staff member per month | Subscription screen, **Office staff** card; seats change in Stripe's portal |
| Each clinician | Whether the practice's office staff may run their schedule. Off until they turn it on, and they can turn it off at any time | Subscription screen, **Office staff** card: "Let the office staff of … run my schedule" |
| The order staff joined | Which staff members a given number of seats covers | — |
| Practice owner and admins | Who is office staff: remove somebody who leaves, restore somebody who comes back | Subscription screen, **Office staff** card, under the clinic's seats |
| Practice owner and admins | Whether two-factor authentication is required at the clinic's front desk. Off until they turn it on | Same card: **Require two-factor authentication for office staff** |

Staff join a practice through **Clinic invitations** on the dashboard, with the role Staff.

## When somebody leaves

The owner or an admin opens the **Office staff** card: the clinic's staff in the order the seats cover them, each marked **Seat covered** or **No seat**, then former staff.

- **Remove** asks first, then takes the front desk away on the person's next request (every front desk route reads the membership; a write takes it again under a lock). Their seat goes to the next staff member in line. What they booked and changed stays attributed to them in each clinician's audit log. The departure is recorded as for any membership (`is_active = false`), and in the owner's audit log.
- **Restore** asks first, and puts them at the **back** of the line for a seat, so restoring never takes the seat of whoever holds it now. An invitation cannot do this: it never reactivates a membership.
- Seats are not changed by either: the card says to lower them in **Manage clinic billing** when one is no longer needed.
- Only office staff are listed and changed here. A clinician's membership carries their charts and plan seat, and is not this card's to change.

## How office staff get in

1. The owner or an admin creates an invitation with the role **Staff**. Its link opens the front desk (`/front-desk#practice-invitation=…`), not the dashboard.
2. Opened signed out, the link is kept in the browser and the sign-in page says **Office staff sign-in / sign-up**: use the address the invitation was sent to. It does not show the clinician's free notes or plans.
3. Signed in (after verifying the address), the account starts at the front desk: **Join … as office staff**, with who sent it, when it expires, and what office staff can and cannot see. **Accept invitation** opens the desk; **Decline** asks first, because the clinic would have to send a new one.
4. From then on, opening GPTDoc (`/app`) goes to the front desk. Office staff are never walked through the clinician's setup, offered a clinician's plan, or shown a dashboard that asks for their first patient.

Where an account starts is decided by the server (`server/src/frontdesk/arrival-rule.ts`), and only for an account whose clinician setup is not finished:

| The account | Starts at |
|---|---|
| Finished the clinician setup, is an owner, admin or provider anywhere, or keeps patients or notes of its own | The workspace, even if it is also office staff somewhere (the sidebar has **Front desk**) |
| Office staff in a practice, or removed from one by its owner | The front desk (which tells a removed account it is no longer office staff) |
| Invited as office staff, and as nothing else | The front desk, with the invitation |
| Invited as a clinician too, or neither | The workspace (the dashboard answers clinician invitations) |

If the answer cannot be read, the account starts in the workspace. `/setup` always opens the clinician setup, for somebody who is office staff and a clinician too.

## Rules

| Rule | Why | Kept by |
|---|---|---|
| **Both decisions are read from the database on every request**: the staff member's seat, and the clinician's permission. | A seat cancelled, a member removed or a permission withdrawn takes effect on the next request, not when a token expires. | `frontdesk/routes.test.ts` |
| **A write takes both decisions again inside its own transaction**, with the membership, seat and permission rows locked. | A permission withdrawn while a booking was on its way is refused, not raced. | `confirmFrontDesk` in `server/src/frontdesk/access.ts` |
| **No clinician's schedule is open until that clinician turns it on.** Owners and admins cannot do it for them. | Joining a practice is agreeing to colleagues, not to an open chart. | `frontdesk/routes.test.ts` |
| **Every query names the columns it returns.** The visit's own notes and every clinical field are never read. | What is not read cannot be shown. | `frontdesk/routes.test.ts` |
| **Every look and every change is in the clinician's audit log**, with the staff member as the actor: looks by the front desk routes (`action = 'view'`, naming the patients shown in `patient_ids`), changes by the audit triggers on patients and appointments. | The clinician can see who looked at their book and who changed it, and "who looked at mine?" has an answer for a patient who asks. | `frontdesk/routes.test.ts` |
| **A patient is not given a second chart without being asked about.** Registering somebody with the same health card (an Ontario card without its version code), the same date of birth and last name, or the same name where one of the two has no date of birth, registers nobody: the desk is shown who it may be, and selects them or says it is somebody else. Two desks registering one patient at once make one chart. | The clinician would open the chart with none of the patient's allergies and history in it. | `frontdesk/routes.test.ts`, `patient-match.test.ts`, `FrontDesk.test.tsx` |
| **A name is found however it is typed**: "cote" finds Côté, "obrien" finds O’Brien. A search that matches more than 20 patients says so. | An empty or cut-off search is how a patient gets registered twice. | `patient-match.test.ts`, `frontdesk/routes.test.ts` |
| **The page keeps itself current.** It asks again once a minute while it is on screen, and when it is returned to, naming the version it already has; until something changes the server answers "unchanged", with nobody's visits and no new audit entry. With no answer the visits stay, marked as possibly out of date; a refusal takes them off the screen. | A desk is open all day, and other desks and the clinician change the same book. It used to show the morning's list until somebody reloaded it. | `useDeskDay.test.tsx`, `frontdesk/routes.test.ts` |
| **One day's visits are never shown under another day's date.** Until the day asked for has been answered, it is loading. | The old day stayed on screen under the new date for as long as the answer took, with buttons that worked. | `useDeskDay.test.tsx` |
| **Nobody is checked in on a day that has not come, or marked a no-show before their time**: the page does not offer it. | Neither can be undone at the desk, and next week's list looks like today's. | `officeStaff.test.ts`, `FrontDesk.test.tsx` |
| **A search needs something to search by**: two letters of a name, a date of birth, or six digits of a health card. Wildcards are removed. | "Show me everyone" is not a front desk task. | `frontdesk/routes.test.ts` |
| **Visits cannot overlap**, and a visit's status moves only along the clinic's rules (the same database triggers as the clinician's own schedule). | The front desk books into the clinician's real schedule. | `frontdesk/routes.test.ts` |
| **Health card numbers are stored as the chart stores them**: letters and digits only. The screen checks the province's format as the clinician's screens do (`src/lib/healthCard.ts`). | One card, one way of writing it. | `frontdesk/routes.test.ts` |
| **A clinic can require two-factor authentication at its front desk.** While it does, a staff member without it keeps their seat, is told why with a way to **Account security**, and every front desk route refuses them (`403 two_factor_required`) until they turn it on: reads check it like the seat, writes take it again under a lock. The card marks who has it on, and asks first when turning the rule on would keep somebody off the desk. | The desk shows patients' names, phone numbers and health card numbers; a clinic should be able to insist on more than a password for that. | `two-factor.test.ts`, `OfficeStaffRoster.test.tsx`, `FrontDesk.test.tsx` |
| **A desk left alone signs itself out**, after a two-minute warning, at the account's own timeout (5 to 120 minutes, 30 unless changed), as the clinician's app does; the next sign-in on that computer is the office staff sign-in, which says why the session ended and comes back to the desk. | A reception computer is shared and left; the day's patients and their phone numbers stayed on screen, signed in, for as long as the tab was open. | `IdleSignOut.test.tsx`, `e2e/front-desk-security.spec.ts` |
| **Office staff reach their own account security from the desk** (**Account security**: password, two-factor, session timeout, sessions and sign-in history), without the clinician's recording settings. | They have no clinician's app to find it in, and an account that reads patients' contact details needs two-factor within reach. | `FrontDesk.test.tsx`, `SecuritySettingsView.test.tsx`, `e2e/front-desk-security.spec.ts` |
| **The page is translated** into every interface language, including what the server refuses: the page says a refusal by its code (`DESK_REFUSALS` in `src/lib/officeStaff.ts`), not in the server's English. | Office staff in Quebec work in French. | `uiMessageCoverage.test.ts` |

## Routes

| Route | Who | What |
|---|---|---|
| `GET /front-desk/clinician` | a clinician in a practice | The practices they are a clinician in, and whether each one's front desk may run their schedule. |
| `PUT /front-desk/clinician` | that clinician | Turns it on or off (`practiceId`, `allowed`). |
| `GET /front-desk` | office staff | Their practices, the seat in each, and the clinicians who allowed it. |
| `GET /front-desk/schedule` | office staff with a covered seat | One day's visits (`practiceId`, `date`), in the clinic's time zone, the clinicians whose schedules are open, and a `version`. Sent back as `known`, an unchanged day is answered `unchanged: true` with no visits, and is not recorded as a look. |
| `GET /front-desk/patients` | office staff with a covered seat | A search of one clinician's patients (`practiceId`, `clinicianId`, `q`): up to 20, and `more` when there are others. |
| `POST /front-desk/patients` | office staff with a covered seat | Registers a patient on a clinician's list: `201` with the patient. Or `200` with `patient: null` and `matches`, the patients already on the list it may be; `confirmedNew: true` registers them anyway. |
| `PATCH /front-desk/patients/:id` | office staff with a covered seat | Corrects contact details and the health card. |
| `POST /front-desk/visits` | office staff with a covered seat | Books a visit. |
| `PATCH /front-desk/visits/:id` | office staff with a covered seat | Moves, confirms, checks in, marks a no-show or cancels. |
| `GET /front-desk/account` | any signed-in account | Where it starts (`arrival`: `front-desk` or `workspace`) and the office staff invitations it could accept now: to its verified address, pending, not expired, from somebody still allowed to invite, to a clinic it is not already in. |
| `GET /front-desk/staff` | the practice's owner or an admin | Its office staff (`practiceId`), current in seat order with whether a seat covers them and whether two-factor is on, then former; and whether the clinic requires two-factor (`requireTwoFactor`). |
| `PATCH /front-desk/staff/:userId` | the practice's owner or an admin | Removes (`active: false`) or restores (`active: true`) an office staff member; answers with the list as it now is. |
| `PUT /front-desk/staff/policy` | the practice's owner or an admin | Requires two-factor at the front desk (`requireTwoFactor: true`) or makes it each staff member's choice again; recorded in their audit log; answers with the list. |
| `POST /front-desk/invitations/:id/accept` or `/decline` | the invited account | Answers an office staff invitation, through the same database function as the dashboard (`practice_invitation_change`), which records it in the audit log. A retry after a dropped connection gets the same answer. |

Refusals: `403 not_practice_staff`, `402 staff_seat_required`, `403 two_factor_required`, `404 clinician_not_shared`, `404 patient_not_found`, `409 visit_overlaps`, `409 visit_started`, `409 visit_change_refused`, `400 time_out_of_range`, `400 search_too_short`, `400 invalid_request`; for invitations `404 invitation_not_found` (not this account's verified address), `409 not_staff_invitation` (a clinician's invitation: answered on the dashboard), `409 invitation_closed` (expired, withdrawn, already answered, or the inviter can no longer invite), `409 already_member`; for the staff list `404 practice_not_managed` (not an active owner or admin of that clinic), `404 staff_member_not_found` (not office staff there: clinicians and owners are never changed by it).

## Follow-ups from a signed note (migration 0094)

In a signed note, choose **Front desk follow-up**, confirm the clinic and a booking window, then **Confirm and send to front desk**. The optional two-week shortcut uses the linked visit's clinic-local date (otherwise the note's creation date), not the day the note is reopened. One active request per signed note prevents duplicates. Withdrawing the request does not cancel an appointment; the clinician may send a new window.

An authorized staff member opens **Front desk → Follow-up booking requests**, selects the clinician and books within the window. The queue contains only the patient's scheduling identity, dates and request state. It does not return a note ID, a quotation or any clinical free text. Clinic membership, paid seat and clinician permission are rechecked for reads and writes; active consent directives withhold the request. Two staff members cannot book one request twice.

The signed note's **Refresh booking status** and **Daily Schedule → My follow-up bookings** read the actual linked appointment. Moving it updates the displayed date; cancellation, no-show or loss of the linked appointment makes the request need rebooking. Only an appointment explicitly booked through the request is linked; an unrelated calendar entry is not proof. This is not clinical completion, patient notification or EMR filing. Include this new workflow in the clinic's staff-access privacy review.

## Before selling it

- The pilot's privacy impact assessment assumes each clinician's chart is theirs alone. Update it for office staff access before staff seats are sold.
- Create the Stripe price and set `STRIPE_CLINIC_STAFF_MONTHLY_PRICE_ID` (`docs/subscription-and-trial.md`, Setting up payment). Without it, staff seats are not offered and no staff account reaches the front desk.
- The production web server serves `/front-desk` (`deploy/nginx-frontend.conf`).
