# The public doctor directory

The one page in this application that needs no account: `/find-care`. It is
a directory of clinicians who opted in, plus links to provincial registries.
It does not check symptoms, and the landing page does not offer to.

The symptom-checker route and component are still in the repository. They
stay off. `POST /public/symptom-checker` answers 403 unless
`PUBLIC_SYMPTOM_CHECKER_ENABLED=true`. That flag is separate from
`AI_CLINICAL_FUNCTIONS_ENABLED`: turning clinical functions on for a
signed-in clinician does not publish possible conditions to anonymous
visitors. Leave the public flag off until counsel has assessed intended use
(`docs/legal-signoff.md`). The rest of this document describes the withheld
checker, so that assessment has the design in one place.

# The withheld symptom checker

When that flag is on, `/find-care` is not what serves it — the page stays a
directory. The route below is the checker. It is not linked from the landing
page.

## Why this is a different kind of feature than the rest of the app

Everything else that sends content to the AI gateway is behind a sign-in,
is about a named patient, and has a clinician reading the output before it
reaches anyone. This route would report possible conditions and an urgency
level directly to a member of the public, with nobody in the loop. That is
why it has its own switch, `PUBLIC_SYMPTOM_CHECKER_ENABLED`, default off,
and why `AI_CLINICAL_FUNCTIONS_ENABLED` is not enough to open it.
`dataBoundaryRefusal()` still applies once the public switch is on.

The directory page is the public surface that does ship. It answers "I
don't have a doctor yet" with an opt-in listing and a provincial registry
link. It does not answer "I don't know what's wrong."

## The emergency check runs before the model does

Every description is checked against a fixed list of emergency phrases —
chest pain, difficulty breathing, stroke signs, uncontrolled bleeding,
anaphylaxis, unresponsiveness, suicidal intent — in both English and French,
**before** the gateway is ever called. A match returns "seek emergency care
now" immediately; the model is not consulted.

This is not a downgrade from "AI-powered." It is the same pre-filter every
public symptom checker runs, because a keyword match is a hard, auditable
rule and a model call is not, and the one branch where being wrong costs a
life is not the one to leave to an LLM's judgment alone. The model is
separately instructed to set `urgency: "emergency"` itself as a second,
independent layer — the keyword list is a floor, not the only check, and
cannot cover every phrasing.

## What is asked for, and why so little

Symptoms as free text, plus three optional fields — an age range (a bucket,
not a birthdate), sex, and how many days. No name, no health card number, no
address up front. The tool is anonymous by design: nothing is stored, and
the request is not tied to an account because there is no account to tie it
to.

**Nothing about a submission is persisted.** No table holds symptom text.
The only thing logged is a request's urgency bucket and which path produced
it (the keyword check or the model) — enough to see whether the emergency
path is firing sensibly, never the words someone typed.

## Structured output, not free text

The model is asked for one function call, `report_possible_conditions`,
with a fixed schema: an urgency level, up to four possible conditions each
with a likelihood and a plain-language reason, a recommended specialty, and
next-step advice. Free-text JSON was rejected in favour of function-calling
for the same reason `extract-follow-up-actions` uses it elsewhere in this
codebase — a schema the gateway is asked to fill in is more reliable than a
JSON blob asked for in prose, and the server still validates every field
before it reaches the response.

Rules baked into the system prompt: never name a specific prescription or
dosage; never claim certainty ("could be", never "you have"); never invent a
statistic or citation; recommend a family doctor by default when unsure. A
result too vague to say anything about resolves to routine, plainly stated,
rather than manufacturing a specific-sounding answer from nothing.

## Finding a doctor: two sources, honestly separated

**This platform's own directory** is opt-in. A physician turns it on from
Settings and fills in a display name, specialty, city, region, whether they
are accepting new patients, and a public contact of their choosing — not
their account email, which is a login credential and is never published.
The search reads this table through `withoutActor()` with an explicit
`listed_publicly = true` filter, the same pattern `auth/service.ts` uses for
every read that happens before an actor exists; the table's own RLS policy
enforces the identical restriction as a backstop, not the only gate.

At launch this directory will have close to nobody in it. That is stated on
the page, not hidden: **"this directory is new and only includes physicians
who opted in."**

**The provincial registry fallback** is what makes the feature useful
before the directory has coverage. A static, hand-authored list
(`src/lib/provincialRegistries.ts`) links to each college's public register
where one exists, and names the local non-emergency health line where one
exists. The Northwest Territories and Nunavut do not publish a searchable
register; those links go to the licensing office, and the page says so.
This is deliberately not an API integration — it changes rarely enough that
hand-maintained data is the honest choice, and it should be reviewed
periodically rather than trusted indefinitely, the same caveat this
codebase already applies to its other public claims.

A result from the symptom checker hands its recommended specialty into the
directory search — filling the field, never running the search on its own.
Nothing on this page makes a network call a visitor did not explicitly ask
for.

## What this does not do

- **No diagnosis.** The disclaimer is on the page, in the result, and in the
  system prompt: this is general information, and only a clinician who
  examines someone in person can diagnose a condition.
- **No treatment.** No specific medication, dosage, or procedure is ever
  named.
- **No booking, no referral, no chart.** Finding a doctor here means finding
  contact information. Nothing about the visit that follows is recorded by
  this platform.

## Verification

Software tests only — no AI evaluation applies; the model call here is
function-calling against a fixed schema, checked with a real stub gateway
the same way `clinical-boundary.test.ts` checks the authenticated AI routes.

- `server/src/public/symptomChecker.test.ts` — the emergency short-circuit
  in both languages, the two safety gates, validation, and the rate limit,
  each checked two ways: the status code, and that the stub gateway recorded
  nothing when it should not have.
- `server/src/public/directorySearch.test.ts` — only opted-in listings are
  ever returned, a bare request with no filter is refused, and the response
  never carries a physician's account email.
- `server/src/account/directoryListing.test.ts` — one physician cannot read
  or write another's listing, and an incomplete row cannot be marked
  public.
- `src/lib/findCare.test.ts` and `src/pages/FindCare.test.tsx` — no
  Authorization header ever leaves the public calls, an emergency result
  renders as an alert rather than a condition list, and the doctor-search
  handoff fills a field without auto-running a search.

## Known limitations

- **The directory has no verification step.** Anyone with a physician
  account on this platform can list themselves with any specialty they
  type in. There is no license-number check against a college registry.
  This is a real gap for a launch feature and the reason the provincial
  registry — which does verify — is shown alongside it rather than in place
  of it.
- **The emergency keyword list is English- and French-only**, and is a
  fixed list rather than a model judgment for a reason, but that means a
  phrasing outside the list depends entirely on the model's own
  instruction to flag `urgency: "emergency"` itself.
- **No geolocation.** The city field is typed, not detected — deliberately,
  to avoid an undisclosed browser-permission prompt and a third-party
  geocoding dependency for a first version.
- **The provincial registry list is static data I authored**, not a live
  feed from each college. URLs and health-line names should be reviewed
  periodically.
