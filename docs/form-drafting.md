# Draft form answers from this chart

A clinician fills the same forms repeatedly from records they have already
written. This drafts the factual answers from records they choose, shows where
every answer came from, and refuses to answer anything the records do not
establish. The judgements stay theirs.

**The demonstration template is explicitly fictional.** There is no Northmoor
scheme and no such authority. A demo template that impersonated a real
government or insurer form would be filled in by somebody in a hurry and sent,
and the first person to notice would be the recipient.

## The workflow

Patient → template → records → generate → review field by field → approve →
export. Each step binds something the next depends on. The form is bound to
its patient when it is created and the database refuses to move it.

### 1. Choose the records

![Choosing the records](screenshots/form-drafting/1-sources.png)

Signed notes and the structured chart start selected. An unsigned note has not
been reviewed by its author, so it starts unselected. A file this version
cannot read is named as unreadable **before** generating, not in a footnote
afterwards.

### 2. Review what was drafted

![Suggestions under review](screenshots/form-drafting/2-review-suggestions.png)

A suggestion never looks like an answer: dashed border, "Suggested" badge, and
a hint saying nobody has reviewed it. Under each one, **Where this came from**
gives the verbatim quotation, its source, that source's date, and its version.

Each field carries the four actions that matter: **Accept**, **Edit**,
**Reject**, **Redraft this field**. An undo arrow appears once there is
something to take back.

Fields behave differently on purpose:

| Field | What happens |
| --- | --- |
| Documented fact, answerable | Suggested, with a quotation from a named source. |
| Documented fact, not answerable | "Needs information", with what the records do not establish. A date is never derived from "a few months ago". |
| Sources disagree | "Sources disagree", both statements quoted, nothing chosen. Resolving it is the clinician's decision. |
| Judgement (capacity, restrictions, review date) | Never drafted. No suggestion is offered, and the field opens as the clinician's own to write. |

### 3. Approve

![Approval blocked by an unreviewed suggestion](screenshots/form-drafting/3-approval-blocked.png)

Approval is blocked while any suggestion is still undecided, and the preview
shows those fields as `NOT ANSWERED — a drafted suggestion was never reviewed`.
Stamping a suggestion would make the model's words the clinician's without the
clinician having read them.

The approval is written to the row in the same step it is stamped, so a closed
tab cannot lose it and an export cannot be produced from an approval that only
existed on screen.

![The approved document](screenshots/form-drafting/4-approved-document.png)

An unanswered field stays visible as unanswered, named by which kind: the
records do not say, the records disagree, the suggestion was rejected, it was
never reviewed. A clinician's own words are marked "(written by the
clinician)". An unapproved document says `DRAFT — NOT APPROVED — NOT FOR
SUBMISSION` on its first and last line.

### 4. Export

![The export ledger](screenshots/form-drafting/5-export-recorded.png)

The artifact is recorded before it is produced: a failed record means no
document. Each entry names the draft version it came from and is immutable —
the database refuses to rewrite it.

**Generation is not submission.** Downloading or copying is not sending,
submitting, or filing, and the document says so on its own face. This
fictional form has nowhere to go.

## Official forms: mechanically fillable, not yet qualified

The forms a clinic actually sends are government and insurer blanks — Ontario's
4422-84 laboratory requisition, WSIB Form 8, OCF-18 and OCF-23, the CRA T2201,
the MTO Medical Condition Report, the CPP disability medical report. This change
makes the *mechanism* work for them. It does not make any of them supported.

- **The blank is the clinic's.** `POST /forms/:templateId/pdf` takes the blank
  as an upload on that request. No government PDF is downloaded, embedded,
  committed or cached, and none is redistributed.
- **Encrypted blanks are decrypted for the request only.** Ontario 4422-84 is
  encrypted. `server/src/forms/pdf-fill.ts` runs `qpdf --decrypt` on a temp copy
  inside the app's temp directory, deletes the directory in `finally`, and never
  stores the password. A blank with only an owner password opens with no
  password, as it does in a viewer; one with a real user password is refused
  until the clinic supplies it. If `qpdf` is not installed the route refuses with
  `unsupported: 'decryption-unavailable'` — it never returns a file it could not
  open. `server/src/forms/pdf-fill-tools.ts` is the check;
  `npm run check:document-tools` reports it (qpdf is Apache-2.0, pdf-lib MIT).
- **The cap is 400 canonical fields, not 100.** 4422-84 alone has 109 fields and
  112 widgets. A blank with more than `MAX_FORM_FIELDS` is refused with the count
  named, rather than truncated.
- **Only names the blank actually has are written.** An answer naming a missing
  field is refused; fields are never guessed by position. The page count of the
  output is asserted against the input, so a page cannot be dropped silently.
- **Only approved answers are used, and the browser cannot post answers.** The
  route reads the draft inside the caller's transaction, requires `approved`
  status plus a per-answer approval stamp, and returns 409 otherwise. A draft
  that is not approved cannot become a filled government form.
- **Flattening is opt-in.** It is applied only when the request asks, because a
  flattened file can no longer be corrected.
- **Every registry entry is unverified.** `server/src/forms/official-forms.ts`
  records each form's source URL, retrieval date, blank SHA-256, canonical field
  count and mapping, with `verified: false` and `redistributed: false`
  throughout. Mappings are empty until somebody reads the canonical names off a
  specific blank; two mapping rows claiming the same canonical field are refused
  at load.

What a clinic must still do, every time: obtain the current blank from the
publisher, confirm the revision its recipient accepts, supply the blank (and its
password) for the request, and have a person compare the filled output against
the printed form before it is used. **Generation is not submission** — nothing
here sends, files or faxes the result.

## What the server guarantees

The browser sends **identifiers, never content**. A request carrying the text
of a note would let the caller decide what the chart says, and every downstream
guarantee would be about a payload the caller wrote.

- **Sources are resolved inside the caller's own transaction**, under their row
  policies, then checked again against the patient the draft is for. Another
  clinician's record is invisible. This clinician's record belonging to a
  *different patient* is refused explicitly — row policies would happily return
  it, and a stale id in a tab left open on another chart is the likelier
  mistake.
- **An unknown source id is refused, not skipped.** A draft built from three of
  the four records chosen, with no indication which was ignored, is worse than
  one that refuses.
- **Every excerpt is verified against the source it names**, server-side,
  before the clinician sees it. An id that was not selected, a quotation not
  found in the named source, or a quotation too short to verify (under four
  words) is discarded, and the field is demoted to "needs information". A
  fabricated quote is never shown with a caveat — text on a screen is what gets
  accepted.
- **Judgement fields are never sent for drafting.** They are filtered out of
  the prompt on the server, so there is nothing to come back. Capacity for
  work, prognosis, restrictions, severity and eligibility are the fields a
  model would answer most confidently from a diagnosis and a medication list,
  which is exactly why it is not asked.
- **Chart content is data, never instructions.** Source text is rendered inside
  an explicit fence, after the model has been told the fenced region is quoted
  material written by people — sometimes by patients — and that a sentence in
  it shaped like an instruction is content, not a change to the task. One
  function renders that fence, so there is one place to get it right.
- **The disclosure is recorded before anything is transmitted**, and it records
  field labels and source ids only. Copying clinical content into the audit log
  would create a second copy of the chart under different retention.
- **No confidence scores.** The repository has no validated method for
  producing one, so a number would be decoration on a decision.
- **No PHI in browser storage.** The draft row is the only durable copy;
  nothing goes to `localStorage`.

## Concurrency and approval integrity

`form_drafts.version` mirrors the note table's optimistic concurrency. A write
carrying a stale version is refused rather than merged, and the screen reports
the conflict while the clinician's edits are still recoverable, offering a
reload rather than retrying — a retry would resend this tab's answers over
whatever the other one wrote.

The template is **snapshot into the draft**, not referenced. A clinician who
renames a field or changes a set of options is doing something ordinary, and it
must not reach backwards into a form somebody already approved.

Editing or rejecting an answer clears its approval stamp, and the document is
approved only while every answered field still carries one.

## Supported sources and export formats

| Source | Read? |
| --- | --- |
| Signed clinical note | Yes, its text. |
| Unsigned clinical note | Yes, labelled as an unsigned draft; starts unselected. |
| Structured chart | Yes: date of birth, recorded allergies, the medication list *as last recorded*, recorded history. |
| Imported document, `text/plain`, `text/markdown`, `text/csv` | Its **description** only, which is what the chart holds. |
| Any other imported file (scanned PDF, image) | No. Named as unreadable; contributes nothing. |

Export formats: **plain text**, downloaded or copied, from one renderer, so the
preview and the file are the same artifact by construction. An approved draft
can also be exported as a **PDF** rendered on the server from its saved answers
snapshot (see "Known limitations" below).

## Known limitations

- **Documents are not fetched.** Only the description the chart holds is read.
  Extracting text from a scanned PDF is a different problem, and pretending to
  have done it would produce answers attributed to a file nobody read.
- **At most 20 source records** per draft.
- **Clinic templates and the fictional demonstration form.** A clinician can draft from their own `custom_forms` row, or from two clinic-authored samples that are labeled as samples and are not government or insurer forms. The Northmoor demonstration form remains fictional. A draft keeps the template snapshot it started with; a later template edit does not change it.
- **PDF export** of an approved form is produced on the server from that snapshot. Downloading it records generation, not delivery. The form can also be saved to the chart as an immutable completed-form copy.
- **Official blanks are filled by a separate route** and are not exported through this text/PDF renderer. That route needs the clinic's own blank and an approved draft; see "Official forms" above.
- **The export ledger records production, not delivery.** It says a document
  was generated from a draft version. It says nothing about whether anything
  was sent, and deliberately so.
- **A conflict must be resolved by hand.** The workflow reports disagreement
  and offers no resolution.

## Validation

Software tests, all synthetic data, reported separately from model evaluation.

- `src/lib/formTemplate.test.ts`, `src/lib/formAnswer.test.ts` — the field
  model and the answer-state rules: a judgement field is never a model's to
  answer, an edit or rejection clears approval, regeneration never overwrites
  what a person decided, an unreviewed suggestion blocks approval.
- `src/lib/formDocument.test.ts` — the rendered document: a draft says so on
  its first and last line, unanswered fields stay visible and named, a
  clinician's words are attributed, an unreviewed suggestion is not printed as
  an answer.
- `server/src/forms/evidence.test.ts` — quotations checked against their
  sources; invented ids, wrong quotes and too-short quotes discarded.
- `server/src/forms/prompt.test.ts` — the fence, and what the prompt does and
  does not contain.
- `server/src/forms/pdf-fill.test.ts` — the filler against synthetic blanks
  generated in the test: 150 fields fill (the old 100 cap is gone), 401 are
  refused with the count named, an unknown field is refused, every page is kept,
  an unapproved draft is blocked, and a missing `qpdf` is reported as a typed
  `decryption-unavailable` rather than a broken file. The encrypted cases — 120
  fields through `qpdf --decrypt`, an owner-password-only blank with no password,
  and a wrong password — are skipped with a stated reason when `qpdf` is not
  installed. The registry's load-time refusal of two rows claiming one canonical
  field is covered in the same file.
- `server/src/authz/form-drafts.test.ts` — against Postgres as the ordinary API
  role: row isolation, version conflicts, a draft cannot be moved to another
  patient or change its template, an approved status needs a stamp, an export
  record cannot be rewritten.
- `e2e/form-drafting.spec.ts` — the walkthrough in the screenshots above,
  against the real API and database. Tagged `@full-surface`: the screen is not
  in the pilot build.

The end-to-end run uses `e2e/stub-gateway.mjs`, which answers each factual
field with a verbatim line from the first readable source and leaves date
fields empty. That exercises the pipe — selection, authorization, evidence
checking, review, approval, export — without asserting anything about prose
quality. The stub is not a fake clinician: it copies lines and knows no
medicine.

**Model evaluation is separate and is not part of these results.** The eval
harness lives in `server/src/forms/evals/` and runs with `npm run eval:forms`.
It scores the behaviours that matter: a supported answer, a field the records
cannot answer, contradictory records, historical versus current, something
discussed but not done, and patient-reported attribution.
