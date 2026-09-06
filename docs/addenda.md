# Addenda reach the record

A correction written after a note is signed has to end up in the clinic's EMR,
and the product has to notice when it has not.

## What was already there, and what it did not do

Signing is irreversible — a database trigger enforces it — so every correction
afterwards is an addendum. That much worked: `note_addenda` exists with its RLS
policies, `add_note_addendum` writes one with a required reason, the note screen
lists them, and `server/src/authz/record-integrity.test.ts` covers the
authorization.

Everything downstream of the table was missing.

**The exported document carried none of them.** `generateClinicalNotePdf` built
its sections from the note body alone. A clinician could correct a dose, see the
correction on screen, export the note, and file a document in the EMR that still
had the wrong dose in it — with nothing anywhere saying the two had diverged.

**The ledger reported the handoff as finished.** `EmrHandoffCard` hid both of its
buttons once a handoff was confirmed. So after correcting a note that had already
been filed there was no way to record having re-filed it, and the heading went on
reading *"Filed in clinic EMR"* — true only of a copy that predated the
correction.

**The server refused to let it be fixed.** `record_emr_export_attempt` raised
`this note is already confirmed in the clinic EMR` for any attempt on a confirmed
handoff, so even a client that wanted to re-file could not.

**Nothing tested any of it.** `record-integrity.spec.ts` proves a signed note
cannot be *edited* and stops there — the half that says no. The half the product
points people at had no end-to-end coverage at all.

## What changed

### The document carries the corrections

`buildNoteDocumentSections` appends an **Addenda** section after the note body:
a line saying the note was signed and then corrected *n* times, then each
correction in its own block with its timestamp and its stated reason.

They go **after** the body and never into it. The signed text has to stay
readable as what was actually signed; a document that folded a later correction
into the original paragraph would misrepresent the record it exists to reproduce.

Which documents carry them is deliberate:

| Document | Carries addenda | Why |
| --- | --- | --- |
| Clinical Note Summary | Yes | It is the note, and it goes to the EMR. |
| SOAP Note | Yes | Same. |
| Referral Letter | Yes | Another clinician acts on it. |
| Work/School Note | No | Its own text says it excludes clinical detail. "Corrected dose to 2.5 mg" in front of an employer is a disclosure, not a completeness fix. |
| Patient-Friendly Summary | No | Addendum bodies are clinical shorthand addressed to another clinician. |
| After-Visit Summary | No | Same, and it is handed over at a moment in time. |
| Medication + Plan Summary | No | Same. |

The handoff card names the three that do carry them, so a clinician picking an
export is not left to discover it from a filed document.

### The signature block stopped lying

Two things were wrong in the same six lines, both found while adding the addenda
section:

- An **unsigned draft** exported with *"Electronically signed by …"* under it.
  That is a false attestation on a document that can end up in a chart. A draft
  now prints "Unsigned draft — prepared by …" and a *printed* date.
- A **signed note** was stamped with `new Date()`, so a copy printed three weeks
  later claimed to have been signed that day. It now carries `note.signedAt`.

### The ledger notices a stale filed copy

`filedCopyState(confirmedAt, addenda)` gives three answers: never filed, current,
or **amended** — confirmed, with corrections written afterwards.

A tie goes to *amended*. The two directions are not symmetrical: reporting a
stale copy as current leaves a wrong document in the system of record and tells
the clinician everything is done, while reporting a current copy as amended costs
one unnecessary re-file.

On *amended* the card says the copy in the EMR predates *n* addenda, lists them
with their reasons, and re-opens its controls.

### The server allows exactly that re-file, and nothing else

`record_emr_export_attempt` no longer refuses every attempt on a confirmed
handoff. It refuses unless the note carries an addendum written **strictly
after** that confirmation — checked in SQL against stored rows, so a client
cannot assert its way past it. The refusal now also says what would make the
attempt legitimate.

An addendum written *before* the confirmation does not count: it was already in
the document that was filed. Without that, the guard would be close to
meaningless, since a note corrected twice almost always has an earlier one.

On a re-open, `confirmed_at` and `confirmed_by` are cleared — leaving them would
have the row claim to be confirmed and awaiting confirmation at once. Nothing is
lost: `emr_handoff_events` is append-only and still holds every previous
confirmation with its destination, method and document hash. A re-file also
resets `retry_count` to zero, because the previous attempt *succeeded* and
counting it as a failure to land would misdescribe both.

No new event status. A re-file is an ordinary attempt followed by an ordinary
confirmation.

## Verification

| Suite | Covers |
| --- | --- |
| `src/lib/addenda.test.ts` | `filedCopyState` across never-filed / current / amended, corrections before and after the handoff, the tie, an unusable date; which templates carry addenda; block rendering, ordering and the reason line. |
| `src/utils/pdfGenerator.test.ts` | That an exported clinical document actually contains the correction; that the signed text and the correction stay visibly apart; that patient-facing and administrative documents do not carry them; the signature block on a draft and on a signed note. |
| `src/components/medical/EmrHandoffCard.test.tsx` | The amended heading and its count, the reasons list, the named carrying templates, re-opened controls, and a correction written before the handoff not counting. |
| `server/src/authz/emr-handoff.test.ts` | Against a real database: a confirmed handoff with no correction is still refused, with a message naming the remedy; an amended one re-opens and clears the stale confirmation; both filings stay in the append-only history; an earlier addendum does not re-open; another clinician cannot. |
| `e2e/addendum.spec.ts` | The journey in a browser: sign, file, correct, see the filed copy reported as behind, file again, settle, and survive a reload. |

The PDF's *content* was untestable before this — jsPDF returns a binary blob, so
every claim about what an exported note contains was unassertable, which is how
the document went this long carrying no addenda past a green pipeline. The
section plan is now a pure function and the assertions above run against it.

## Known limitations

- **A document already filed in the EMR is not recalled.** The product records
  that the copy is stale and helps produce a current one; getting the old
  document out of the EMR is the clinic's own process, and nothing here should
  pretend otherwise.
- **The re-file is trusted the same way the first filing is.** Confirmation is a
  clinician asserting the EMR received it. That is what the ledger has always
  measured, and this changes nothing about it.
- **Patient-facing documents stay silent about corrections.** A patient handed an
  after-visit summary before a dose was corrected is not reached by any of this.
  Telling them is a clinical act and belongs to the clinician; a feature that
  paraphrased chart addenda for patients would need its own design and its own
  evaluation.
- **Addendum bodies are not checked against the sources.** "Review with sources"
  runs on the draft. An addendum is the clinician's own words after signing and
  is filed as written.
