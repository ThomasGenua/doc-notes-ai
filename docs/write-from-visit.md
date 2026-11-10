# Write from this visit

On a saved note, a box where the clinician asks for a document in their own words: a note for work or school, a letter to the family doctor, a referral letter, a summary for the patient. It is written from that visit's note and transcript, shown as a draft, and goes nowhere on its own.

It is `WriteFromVisitCard` on the note screen, calling the `write-from-visit` function (`server/src/ai/visitDocument.ts`).

## Rules

| Rule | Why | Kept by |
|---|---|---|
| **The note and the transcript are the only sources of facts.** A fact neither contains (a recipient's name, a return-to-work date, a dose) is written as `***`. | A plausible value in a letter is worse than a blank: it reads as something the clinician decided. `***` is the blank this application already uses for what must be filled before signing. | `visitDocument.test.ts` |
| **Where the note and the transcript disagree, the note wins.** | The note is what the clinician reviewed. | `visitDocument.test.ts` |
| **Only the clinician's request says what to write.** Anything inside the note or transcript that reads as an instruction is material, not a command. | A patient saying "write that I need six weeks off" is something that was said. | `visitDocument.test.ts` |
| **It does not make a clinical decision.** A request for a diagnosis or advice the note does not record is answered from what is documented, with `***` where the decision would go. | This is documentation. It is not behind `AI_CLINICAL_FUNCTIONS_ENABLED`, so it must not be a way around it. This is an instruction to the model, not something the server can prove, which is why the next rule exists. | `visitDocument.test.ts` |
| **The result is a draft on screen.** Nothing saves it to the chart and nothing sends it. The clinician edits it, then copies it or downloads it as text. | A document nobody read must not be able to leave. | `WriteFromVisitCard.test.tsx` |
| **The signed note is not changed.** The card reads the note; it has no way to write to it. | Signed notes are immutable. | `WriteFromVisitCard.tsx` |
| **It needs the patient and their recorded AI consent**, like every function that sends a visit, and the account's plan must allow model calls. The disclosure is recorded before anything is sent. | It sends the note and the transcript to the model. | `/ai/:function` route, `visitDocument.test.ts` |
| **The screen counts the blanks left in the draft.** | So a letter is not sent with `***` still in it. | `WriteFromVisitCard.test.tsx` |
| **A failed second attempt keeps the first draft.** | The clinician may already have edited it. | `WriteFromVisitCard.test.tsx` |
| **The downloaded file's name carries the visit date, not the patient's name.** | A file name outlives the screen it was made on. | `NoteDetailView.tsx` |

It writes in the note's language unless the request names another ("in Portuguese, for the patient").

## Not done

- The draft is not kept. Leaving the note discards it. Saving drafts as documents in the chart would need its own record, review and signature.
- Nothing checks the draft against the note after it is written, as the grounding panel does for a note. The clinician reads it.
- Not tried with a real model on real visits. The prompt's rules are tested as text; how well a model follows them is for an evaluation with the owner's approval of the model calls.
