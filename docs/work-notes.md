# Work and school notes

A note for a patient to hand an employer or a school. It is in the pilot: **Tools → Work & School Notes**.

## What it does

1. **Choose a patient** (active charts only) and the **day they were seen**.
2. **Say who it is for:** an optional addressee (an employer, a school; blank reads "to whom it may concern") and work, school or other activities.
3. **Optionally excuse the patient for a period:** the first and last calendar day of the absence, an optional return date, and optional restrictions or accommodations.
4. **Optionally add anything else**, in your own words, and tick "Include the date of birth" if the recipient needs it.
5. **Write the note.** It appears in an editable box, in English or French. Change anything.
6. **Send it:** Copy, Download (.txt), Print, or Fax.

## What it will and will not say

The reader is an employer or a school, not a clinician. The note says who was seen and on what day, that you are vouching for it, and, if you chose, that they are excused between two days.

| Rule | Why |
|---|---|
| **It says nothing about why** unless you type it in "Anything else to include". The chart is not read into it: no diagnosis, allergy or medication ever appears. | The reason someone was seen is the patient's to share. |
| **No pronouns.** "Please excuse Margaret Adeyemi from work…", "a consulté" in French. | Nothing the software knows says how a patient should be referred to. |
| **The dates are calendar days, formatted as the days they are.** "2026-03-01" is the first of March in Toronto, in Honolulu and in Auckland. | A UTC-midnight parse prints the day before west of Greenwich. |
| **It will not say a patient was seen on a day that has not come.** | It would attest to a visit that has not happened. |
| **It checks the record for a visit that day** (an appointment that was not cancelled or missed, or a note) and warns if there is none, or if the record could not be read. It still lets you write. | A phone call is a visit too, and you are the authority. The check is there to catch the wrong date or the wrong patient before it reaches an employer. |
| **It warns when the absence starts before the visit.** | Backdating is a professional judgement; the warning asks you to state only what you can attest to. |
| **An absence needs both ends, in order, and a return date after it.** | A note with one end, or a return before the last day, is a note nobody can act on. |
| **It is signed by the name on your profile, or not written.** | No "Physician". |
| A note **belongs to the patient it was written for.** Choosing another patient clears it, with a confirmation, along with the addressee, dates and anything typed. Fax sends the note's patient and its edited text. | The same defect the referral letter had: a document written for one patient released under the next one chosen. |
| Copy, Download and Print each **record the disclosure first** (`audit_logs`, action `export`, kind `work_note`, the method; never the words) and release nothing if it cannot be recorded. Fax is recorded by the server. | An export that cannot be recorded does not go out. |

## The note's language

English or French, chosen on the screen and independent of the screen's own language ("attestation médicale", a no-break space before colons, a French long date, "à qui de droit"). The wording is an implementation draft, not reviewed by a native-speaker clinician (`docs/multilingual-interface.md`); you edit the note before it leaves.

## Where it lives

| | |
|---|---|
| Screen | `src/components/medical/WorkNoteView.tsx` |
| Note text | `src/lib/workNote.ts` — a pure function |
| Shared with the referral letter | `LetterReleaseCard.tsx` (the editable text and the four ways it leaves), `useActivePatients`, `useSenderProfile` |
| Catalog | `src/lib/workNoteMessages.ts` |

## Tests

- `src/lib/workNote.test.ts` — the whole English note, the French one, nothing about why, no pronoun, addressee and licence handling, calendar days under any browser zone, every problem the entries can have.
- `src/components/medical/WorkNoteView.test.tsx` — what it writes and refuses, the visit check (none, cancelled only, note only, unreadable, the clinic day's range), the pre-visit warning, the patient binding (mutation-checked), the audit record and the release refusal.
- `e2e/work-note.spec.ts` — in the shipped build: the warning for a patient with no visit, the note's dates and wording, Download of exactly the edited text with the `work_note` audit row, Fax reporting nothing was sent while the ledger names the patient and addressee, switching patient clearing everything, a future visit day refused, a French note.

## Known limitations

- **Save to chart** keeps the exact edited text as an immutable copy, also saved before Copy, Download, Print or opening Fax. Reopen it under **Patients → patient → Saved letters**. It remains read-only; editing the original creates a new copy. Saving does not sign it, send it or prove delivery. Failed saves stop releases and leave the editor intact for retry. Patient-access exports include these copies; archived charts retain readable history. Requires `server/migrations/0032_chart_letters.sql` and `0033_document_workflow.sql`. Unfinished notes are server-side drafts. PDF download is of the saved snapshot. The note still contains only what the clinician included.
- **One kind of note.** Not the forms employers, insurers or governments send for a clinician to complete; those have their own fields and rules, and are a separate feature (see `docs/form-drafting.md`, which has only a fictional demonstration form).
- **Whole days only.** No part-day absences or times.
- **Letterhead and an optional signature image** can be placed on the PDF. The image is a picture the clinician chose to apply. It is not a verified digital signature, and a typed name does not mark the note signed.
- **No fax provider is configured in this repository**; faxing needs one on the server. Print and download work without it.
