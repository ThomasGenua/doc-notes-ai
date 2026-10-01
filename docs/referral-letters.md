# Referral letters

A letter from the clinician to a specialist, written from a patient's chart. It is in the pilot: **Tools → Referral Letters**.

## What it does

1. **Choose a patient.** Active charts only (archived ones are not offered), every page of them.
2. **Optionally start from a signed note.** The patient's signed notes are listed by date and chief complaint. Choosing one fills the reason with the chief complaint and the history with the note's *assessment* plus the chart's past medical history. The note's plan is not copied into the history.
3. **Say who it is for.** A specialty from the list (or "Other", typed), an optional named doctor, an urgency (routine, within 2 weeks, within 48 hours) and a letter language (English or French).
4. **Check what the chart supplies.** Allergies, current medications and past history are filled from the chart into boxes the clinician can correct. Investigations and results are typed in; nothing is attached automatically.
5. **Write the letter.** It appears in an editable box. Change anything.
6. **Send it.** Copy, Download (.txt), Print, or Fax.

## What it will not do

These are the things the earlier version got wrong, each held by a test.

| Rule | Why |
|---|---|
| A letter belongs to the patient it was written for. Choosing another patient clears it, with a confirmation, along with the reason, allergies, medications and history. Fax sends the *letter's* patient and text. | The old screen kept the patient in live form state: generate for A, pick B, press Fax, and A's letter went out under B's chart. |
| It never says anything is attached. A section with nothing in it is left out. | The old letter told every specialist "Results attached" and "Please see attached records". Nothing is ever attached. |
| Allergies are always in the letter. An empty list reads "None recorded in the chart", never "no known allergies". | The chart holds a list; an empty list is not a clinical statement. |
| It is signed by the name on the profile, or not written. | The old screen signed "Physician". |
| The letter's date is the clinic's day, and the date of birth is the stored day. | Browser time and UTC-midnight parsing each print the wrong day west of Greenwich. |
| Copy, Download and Print each record the disclosure (`audit_logs`, action `export`, the letter's patient, the method) **before** releasing anything, and release nothing if it cannot be recorded. Fax is recorded by the server before the provider sees it. | An export that cannot be recorded does not go out (same rule as the chart PDF). The audit row holds no letter text. |
| With no fax provider set up, the dialog says **nothing was sent**. | It used to say the document was "queued". No job drains that queue when a provider appears, so a clinician who trusted the word would have a referral that never went. |

## The letter's language

English or French, chosen on the screen and independent of the screen's own language, because those are the two a Canadian specialist reads. French uses "demande de consultation", a no-break space before colons, and a French long date. The wording is an implementation draft, not a translation reviewed by a native-speaker clinician (see `docs/multilingual-interface.md`); the clinician edits the letter before it leaves. The clinician's own words (reason, history, results) are never translated.

## Where it lives

| | |
|---|---|
| Screen | `src/components/medical/ReferralLetterView.tsx` |
| Letter text | `src/lib/referralLetter.ts` — a pure function, so the words are tested without a screen |
| Catalog | `src/lib/referralLetterMessages.ts` (six languages) |
| Fax dialog | `src/components/medical/FaxSendDialog.tsx` — shared with prescriptions; now translated |
| Fax server | `server/src/fax/` — job ledger, disclosure audit row, `503` when no provider |

## Tests

- `src/lib/referralLetter.test.ts` — the whole English letter, the French one, empty allergies and medications, the clinic-day date under three browser time zones, title handling, file names.
- `src/components/medical/ReferralLetterView.test.tsx` — the patient binding (switching clears; declining keeps; Fax receives the letter's patient and the *edited* text), active charts only, missing signer / patient / specialty / reason, disclosure recorded first and nothing released when it cannot be, a blocked print window.
- `e2e/referral-letter.spec.ts` — in the shipped build: allergy from the chart, a signed note starting the reason, the stored date of birth, Download of exactly the edited text with the audit row against Margaret, Fax reporting that nothing was sent and the server's ledger naming Margaret and the edited text, switching to Desmond clearing everything, and a French letter.

## Known limitations

- **Saving is not signing or delivery.** Use **Save to chart** to keep the exact edited text. Copy, Download, Print and opening Fax first save that exact snapshot and refuse to proceed if saving fails. In **Patients → patient → Saved letters**, reopen the read-only copy to copy, download, print or fax again. Edits create another immutable snapshot; prior copies are never overwritten. The server derives the patient name from the chart, isolates physicians, retains history on archived charts, and includes the text in the patient-access export. `server/migrations/0032_chart_letters.sql` and `0033_document_workflow.sql` are required. An unfinished letter is a server-side draft (not browser storage) and can be resumed from the chart. Download PDF uses the saved snapshot and the letterhead frozen at that moment. Saving, copying, printing or downloading does not mark a referral sent.
- **No eReferral.** Ontario's Ocean eReferral is not integrated. Fax, print or download are the routes.
- **No fax provider is configured in this repository.** Faxing needs a contracted provider that holds PHI in Canada (`FAX_PROVIDER` and its credentials on the server); until then the dialog says nothing was sent.
- **The note prefill takes the assessment only.** It does not summarise the note; the clinician reads and edits.
- **Specialties are a fixed list** plus a typed "Other". Recipients the clinician has entered live in a personal address book (not a scraped directory). Changing a contact does not rewrite letters already saved.
- **The list of signed notes is the 20 most recent.**
