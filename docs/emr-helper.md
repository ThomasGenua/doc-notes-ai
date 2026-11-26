# The EMR helper

A browser extension that types a signed note into the clinic's web EMR, and the
button in GPTDoc that hands it the note.

## What it is for

GPTDoc is not the system of record. Every signed note has to be carried into
the clinic's EMR by the clinician, and until now the only ways were Copy (whole
note, or one section at a time) and Download. Section by section that is: copy,
switch tab, click the field, paste, switch back, and again for each section.

The helper removes the switching. The note is sent to it once. It then sits in
a side panel beside the EMR with a button for the whole note and one for each
section, and types the chosen piece at the caret of whatever field the
clinician clicked.

It is deliberately small. It is not an interface to any EMR: it knows nothing
about OSCAR, Juno, TELUS CHR or Med Access, reads nothing from their pages, and
saves nothing in them. It types where it is pointed. The clinician still looks
at the chart and still confirms the handoff in GPTDoc.

How to install it, what it asks the browser for, and what it cannot reach are
in [`extension/README.md`](../extension/README.md).

## Where it sits in the handoff

`EmrHandoffCard` is the ledger for a signed note's way into the EMR: approved,
then an export attempt, then a confirmation by the clinician that the note is
there. The helper is one more way of making an attempt. Nothing about the
ledger changed, and no migration was needed.

| Step | What happens | What the ledger records |
| --- | --- | --- |
| The card appears | GPTDoc asks the page "is the helper here?" and waits half a second | Nothing |
| No answer | The card is exactly as it was. No button, no mention of a helper | Nothing |
| **Send to EMR helper** | The helper is offered the note as formatted for the practice's EMR, with its sections | Nothing yet |
| The helper answers "taken" | A message says to click a field in the EMR and press Insert | One export attempt, method **Typed / pasted into EMR** |
| The helper refuses, or does not answer in three seconds | A message says to use Copy or Download | Nothing |
| The clinician presses Insert, once or ten times | The text is typed into the EMR | Nothing more |
| **Confirm received in EMR** | As before | The confirmation |

Three things follow from that table and are worth knowing.

**The attempt is recorded when the helper takes the note, not when it types.**
The helper tells GPTDoc nothing about what it did with the note: that is the
rule that keeps it from being a channel out of the EMR. So "attempted" means
"handed to the helper", exactly as Copy's attempt means "put on the clipboard".
Neither is evidence the note reached the chart. Confirm is, and it is still a
person's statement after looking.

**One send is one attempt.** Typing five sections is one filing, not five
retries. Sending the same note again later, because the helper's fifteen
minutes ran out, is a second attempt and is recorded as one.

**A correction still blocks Confirm.** An addendum written after the send is
newer than the attempt, so the existing rule applies: Confirm stays disabled
and the card says the exported copy does not include it. Sending again carries
it.

## A corrected note is sent whole

A note with addenda is sent to the helper as one piece, with the corrections
after the signed text, and with no sections. The panel then offers only
"Insert whole note".

This is the rule the card already had for copying one section: a section typed
on its own cannot carry a correction, and a chart holding the uncorrected
assessment with nothing beside it is the failure the addenda work exists to
prevent. The helper cannot tell a corrected note from any other and types
whatever sections it is given. So the rule is kept where the note is put
together, in `sendToHelper`, and the card's tests fail if a corrected note goes
out with sections.

## What could go wrong, and what stops it

**The wrong patient's note in a chart.** This is the mistake that matters most.
The panel's heading is the patient's name and the visit date, and so is the
first line of the right-click menu. The helper holds one note: sending a second
replaces the first, so there is never a list to pick the wrong one from. Each
hold has its own id, and every Insert button and menu line carries the id of
the hold it was drawn for. If another note arrives in the instant between the
panel being drawn and the button being pressed, nothing is typed and the panel
says a different note has arrived.

**A note left behind on a shared workstation.** The note is held in memory
only. It is forgotten after 15 minutes by an alarm, and again by an age check
every time it is read, in case the alarm was late. It is forgotten on Clear,
when another note is sent, and when the browser closes. Signing out of GPTDoc
tells the helper to forget before the server is asked, so a failed sign-out
cannot skip it, and so does a session ended from elsewhere (another tab, or a
session revoked on the server).

**Text typed somewhere the clinician did not choose.** The helper types only
into the field that has the caret in the tab beside the panel, or the field
that was right-clicked. It refuses GPTDoc's own pages, pages that are not web
pages, password boxes, read-only and disabled fields, and fields that are not
for text. On a page with two editors in two frames it types into the one that
was clicked, not both.

**Part of a note.** A field with a length limit would take the start of a note
and drop the rest, and a paste does exactly that without a word. The helper
types nothing into a field too short for the text, and says so.

**Another site reading the note, or planting one.** The helper listens only on
GPTDoc's addresses, in the page itself and not in a frame, and its background
script checks the sender again. It answers a page with "I am here", "taken" or
"not taken" and nothing else, so no page, GPTDoc included, can read back what
it holds. A script running inside a GPTDoc page could send it a note, which is
the same trust the page's own Copy button already has.

**The helper itself leaking.** It has no server and makes no network request.
It does not touch the clipboard, writes nothing to disk and logs nothing. A
test reads every file in `extension/` and fails if any of that changes.

## Packaging and status

**Built, not published.** `npm run build:extension` writes
`dist/gptdoc-emr-helper-<version>.zip` from
`extension/manifest.production.json`; `npm run check:extension` validates the
same tree without writing and is part of CI and the pre-merge check. No
developer account has been created, nothing has been uploaded to the Chrome Web
Store or Edge Add-ons, and no listing has been reviewed. The account, fee,
privacy-policy URL and listing steps are in
[`extension/STORE.md`](../extension/STORE.md) and need the product owner.

**Web EMRs only.** It types into fields on web pages. Desktop EMRs — PS Suite,
Accuro — are programs, not pages, and no browser extension can type into them;
Copy in GPTDoc is the way there. A field inside a frame served by a different
site from the page around it is refused too.

**Not tried against a live EMR.** Everything below is tested on stand-in pages
with the same kinds of field. It has not been run against OSCAR, Juno, TELUS CHR
or Med Access, and Edge has not been tried at all. That test has to happen in a
clinic's test chart before a clinic relies on it.

## What is tested, and what is not

Run from the repository root.

| What | Where | How |
| --- | --- | --- |
| GPTDoc's half of the conversation | `src/lib/emrHelper.test.ts` | Unit |
| The button, the payload, the ledger entry | `src/components/medical/EmrHandoffCard.test.tsx` | Unit |
| Sign-out empties the helper | `src/hooks/useAuth.emrHelper.test.tsx` | Unit |
| Typing: text boxes, editors, frames, components, refusals | `src/lib/emrHelperInsert.test.tsx` | Unit, in jsdom |
| What counts as a note, who it is taken from, how long it is held, the menu, the manifest, "sends nothing" | `src/lib/emrHelperExtension.test.ts` | Unit, with a stand-in for the browser |
| GPTDoc's real half joined to the helper's real listener and background script | The last section of the same file | Unit |
| The side panel | `src/lib/emrHelperPanel.test.ts` | Unit |
| The store package: no localhost, one version, `--check` clean | `extension/build.test.mjs` | Node test |
| The extension itself in Chromium | `scripts/check-emr-helper.mjs` | By hand |

The last one loads `extension/` into a real browser and uses it against two
pages served locally. It is not part of `vitest` or `playwright test`.

**Not tested anywhere:**

- **Any live EMR.** The stand-in pages have the same kinds of field. They are
  not OSCAR. What an EMR does with typed text when the chart is saved, and what
  its own scripts do when a field changes or loses the caret, can only be seen
  in that EMR.
- **The parts of the browser a script cannot press.** The toolbar button, the
  side panel as a side panel (the check opens the same page as a tab), the
  browser's "allow this site?" question, and the right-click menu itself (the
  check hands the handler the event a press would send).
- **Real loss of focus to the side panel.** The check switches off the headless
  browser's pretence that every page has the focus and brings another tab
  forward, and typing at the caret still works. That is close to pressing a
  side panel, and not the same.
- **Edge.**

## Before a clinic uses it

1. Publish it. The package is built (`npm run build:extension`); publishing
   needs the product owner's store accounts (see `extension/STORE.md`). Until
   then it can only be loaded by hand in developer mode, which is not something
   to ask of a clinic.
2. Try it in that clinic's EMR, in a test chart: each kind of field the note
   goes into, then save the chart and read what was saved.
3. Decide whether the clinic's EMR opens the chart in a pop-up window. If it
   does, the right-click menu is the way in, and staff should be shown it.
