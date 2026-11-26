# Front desk

See [callback history and saved follow-up routines](./clinic-callbacks-and-shortcuts.md) for booking-request calls, responsibilities and dates.

What a clinic's office staff can do with a paid seat: run the schedules of the clinicians who allow it. One page, `/front-desk`, for an account that is staff in a practice whose office staff seat covers it.

This is the one deliberate exception to solo-clinician charts (`docs/deployment.md`). It is narrow on purpose.

## What staff can and cannot do

| Can | Cannot |
|---|---|
| See the day's visits of each clinician who allowed it: time, patient name, visit type, length, status | Open a note, a recording, a transcript, a prescription or a result |
| Book a visit for one of that clinician's patients | See allergies, history, medications, or the notes on a visit |
| Confirm, check in, reschedule, mark a no-show, or cancel a visit before it starts; cancel one after check-in if the patient leaves | Change a visit once the clinician has it (in the room onwards), or anything after it ended |
| Find a patient by name, date of birth or health card number | List a clinician's patients without searching |
| Register a patient: name, date of birth, phone, email, health card | Change a patient's name or date of birth |
| Correct a patient's phone, email, address and health card | Reach a clinician who has not allowed it, or another practice |

## Who decides

| Who | Decides | Where |
|---|---|---|
| Practice owner | How many staff seats to pay for, at CAD 49 per staff member per month | Subscription screen, **Office staff** card; seats change in Stripe's portal |
| Each clinician | Whether the practice's office staff may run their schedule. Off until they turn it on, and they can turn it off at any time | Subscription screen, **Office staff** card: "Let the office staff of … run my schedule" |
| The order staff joined | Which staff members a given number of seats covers | — |

Staff join a practice through **Clinic invitations** on the dashboard, with the role Staff.

## Rules

| Rule | Why | Kept by |
|---|---|---|
| **Both decisions are read from the database on every request**: the staff member's seat, and the clinician's permission. | A seat cancelled, a member removed or a permission withdrawn takes effect on the next request, not when a token expires. | `frontdesk/routes.test.ts` |
| **A write takes both decisions again inside its own transaction**, with the membership, seat and permission rows locked. | A permission withdrawn while a booking was on its way is refused, not raced. | `confirmFrontDesk` in `server/src/frontdesk/access.ts` |
| **No clinician's schedule is open until that clinician turns it on.** Owners and admins cannot do it for them. | Joining a practice is agreeing to colleagues, not to an open chart. | `frontdesk/routes.test.ts` |
| **Every query names the columns it returns.** The visit's own notes and every clinical field are never read. | What is not read cannot be shown. | `frontdesk/routes.test.ts` |
| **Every look and every change is in the clinician's audit log**, with the staff member as the actor: looks by the front desk routes (`action = 'view'`), changes by the audit triggers on patients and appointments. | The clinician can see who looked at their book and who changed it. | `frontdesk/routes.test.ts` |
| **A search needs something to search by**: two letters of a name, a date of birth, or six digits of a health card. Wildcards are removed. | "Show me everyone" is not a front desk task. | `frontdesk/routes.test.ts` |
| **Visits cannot overlap**, and a visit's status moves only along the clinic's rules (the same database triggers as the clinician's own schedule). | The front desk books into the clinician's real schedule. | `frontdesk/routes.test.ts` |
| **Health card numbers are stored as the chart stores them**: letters and digits only. The screen checks the province's format as the clinician's screens do (`src/lib/healthCard.ts`). | One card, one way of writing it. | `frontdesk/routes.test.ts` |
| **The page is translated** into every interface language. | Office staff in Quebec work in French. | `uiMessageCoverage.test.ts` |

## Routes

| Route | Who | What |
|---|---|---|
| `GET /front-desk/clinician` | a clinician in a practice | The practices they are a clinician in, and whether each one's front desk may run their schedule. |
| `PUT /front-desk/clinician` | that clinician | Turns it on or off (`practiceId`, `allowed`). |
| `GET /front-desk` | office staff | Their practices, the seat in each, and the clinicians who allowed it. |
| `GET /front-desk/schedule` | office staff with a covered seat | One day's visits (`practiceId`, `date`), in the clinic's time zone. |
| `GET /front-desk/patients` | office staff with a covered seat | A search of one clinician's patients (`practiceId`, `clinicianId`, `q`). |
| `POST /front-desk/patients` | office staff with a covered seat | Registers a patient on a clinician's list. |
| `PATCH /front-desk/patients/:id` | office staff with a covered seat | Corrects contact details and the health card. |
| `POST /front-desk/visits` | office staff with a covered seat | Books a visit. |
| `PATCH /front-desk/visits/:id` | office staff with a covered seat | Moves, confirms, checks in, marks a no-show or cancels. |

Refusals: `403 not_practice_staff`, `402 staff_seat_required`, `404 clinician_not_shared`, `404 patient_not_found`, `409 visit_overlaps`, `409 visit_started`, `409 visit_change_refused`.

## Follow-ups from a signed note (migration 0094)

In a signed note, choose **Front desk follow-up**, confirm the clinic and a booking window, then **Confirm and send to front desk**. The optional two-week shortcut uses the linked visit's clinic-local date (otherwise the note's creation date), not the day the note is reopened. One active request per signed note prevents duplicates. Withdrawing the request does not cancel an appointment; the clinician may send a new window.

An authorized staff member opens **Front desk → Follow-up booking requests**, selects the clinician and books within the window. The queue contains only the patient's scheduling identity, dates and request state. It does not return a note ID, a quotation or any clinical free text. Clinic membership, paid seat and clinician permission are rechecked for reads and writes; active consent directives withhold the request. Two staff members cannot book one request twice.

The signed note's **Refresh booking status** and **Daily Schedule → My follow-up bookings** read the actual linked appointment. Moving it updates the displayed date; cancellation, no-show or loss of the linked appointment makes the request need rebooking. Only an appointment explicitly booked through the request is linked; an unrelated calendar entry is not proof. This is not clinical completion, patient notification or EMR filing. Include this new workflow in the clinic's staff-access privacy review.

## Before selling it

- The pilot's privacy impact assessment assumes each clinician's chart is theirs alone. Update it for office staff access before staff seats are sold.
- Create the Stripe price and set `STRIPE_CLINIC_STAFF_MONTHLY_PRICE_ID` (`docs/subscription-and-trial.md`, Setting up payment). Without it, staff seats are not offered and no staff account reaches the front desk.
- The production web server serves `/front-desk` (`deploy/nginx-frontend.conf`).
