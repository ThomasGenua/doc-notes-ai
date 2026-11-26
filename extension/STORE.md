# Store listing paperwork: GPTDoc EMR helper

This is the copy and the answers a store submission needs. It is **not** a
submission: nothing here has been uploaded, no developer account has been
created, and the steps that need a person are marked **Needs Thomas**.

The package it describes is built by `npm run build:extension` and is
`dist/gptdoc-emr-helper-<version>.zip`. That zip contains the production
manifest (`extension/manifest.production.json`, renamed to `manifest.json`), so
it listens on `https://gptdoc.ai/*` and `https://www.gptdoc.ai/*` and nowhere
else.

## Listing copy

**Name** (already in both manifests)

```
GPTDoc EMR helper
```

**Summary** (Chrome's hard limit is 132 characters)

```
Types a signed GPTDoc note, or one section, into the EMR field you click. Sends nothing anywhere; forgets it in 15 minutes.
```

**Detailed description**

```
GPTDoc writes the note. Your EMR is the chart. This helper carries the signed
note from one to the other without copy, switch tab, paste, switch back.

In GPTDoc, open a signed note and press "Send to EMR helper". The note is held
on this computer for at most 15 minutes. In the EMR tab, press the helper's
toolbar button to open its side panel: it shows whose note is held, for which
visit, and until when. Click into the field in the EMR, then press Insert for
the whole note or for one section. The text is typed at the caret.

A note with corrections is sent whole, with the corrections after the signed
text, because a section typed on its own would leave the corrections out.

What it does not do:
- It sends nothing anywhere. There is no server, no analytics and no telemetry.
- It reads nothing from the EMR page.
- It does not use the clipboard and writes nothing to disk.
- It types only into the field you clicked: not into GPTDoc, not into a password
  box, not into a read-only or disabled field, and not into a field too short
  for the text.
- It forgets the note after 15 minutes, when you press Clear, when another note
  is sent, when you sign out of GPTDoc, and when the browser closes.

It works with web EMRs in Chrome 116 or later: plain text boxes, one-line
fields, rich-text editors, editors inside a frame of the same site, and fields
inside web components. It cannot type into a desktop EMR such as PS Suite or
Accuro, because those are programs rather than web pages; use Copy in GPTDoc
there.

The helper is a way of typing, not an interface to any EMR. It knows nothing
about OSCAR, Juno, TELUS CHR or Med Access. Read what was typed in the chart and
confirm the handoff in GPTDoc, as before.
```

**Single-purpose statement** (Chrome asks for one)

```
To type a note handed to it by GPTDoc into the web EMR field the clinician
clicks. It has no other purpose and no other way of moving text.
```

**Category**: Productivity. Secondary: Health (if the dashboard offers one).

**Language**: English (the panel and the right-click menu; GPTDoc's own button
and messages are in GPTDoc's six languages).

## Permission justifications

Chrome and Edge ask for one sentence per permission. These say what the code
does, not what it might do.

| Permission | Justification |
| --- | --- |
| `scripting` | Runs one small function in the EMR tab, only when the clinician presses Insert or a right-click menu line, to type the held text at the caret. |
| `activeTab` | Lets the helper type into the tab in front of the clinician after they press its toolbar button or use its right-click menu there. The helper is installed with access to no site. |
| `sidePanel` | The panel that shows whose note is held, for which visit, until when, and the Insert buttons. It sits beside the EMR instead of covering it. |
| `storage` | Holds one note in `chrome.storage.session`: memory only, not written to disk, gone when the browser closes, and forgotten after 15 minutes at most. |
| `alarms` | Forgets the held note after 15 minutes, even when the panel is closed or the browser has been asleep. |
| `contextMenus` | Offers "Insert whole note" and one line per section on a right-click in an EMR field, for EMR windows that have no toolbar or side panel. The first line names the patient. |
| Optional host permission (`https://*/*`) | Asked for **one site at a time**, never at install. Pressing "Always allow the helper on this site" makes the browser ask its own question for that origin only; it saves pressing the toolbar button first on that EMR. Revocable in the browser's extension settings at any time. |

No other permission is requested. There is no `host_permissions` entry, no
`web_accessible_resources`, no `externally_connectable`, and no change to the
content security policy.

## Privacy

Paste-ready, for the store's privacy form and for the privacy policy page the
store requires.

**What the helper handles.** A signed note is handed to the helper by GPTDoc,
on the clinician's own computer. It is held in the browser's session storage:
memory only, one note at a time, for at most 15 minutes. It is forgotten when
the clinician presses Clear, sends another note, signs out of GPTDoc, or closes
the browser, and by an alarm after 15 minutes regardless.

**Where it goes.** Nowhere. The helper makes no network request, has no server,
and contains no analytics, telemetry or remote code. The note leaves the helper
in exactly one way: as text typed into the field the clinician clicked in the
EMR. It reads nothing from the EMR page; the function that types answers with
one word (`inserted`, `no-field`, `refused`, `too-long` or `frame`) and returns
no page content. It does not use the clipboard and logs nothing.

**What GPTDoc learns.** Only that the helper is installed, and whether a note
was taken. GPTDoc never receives the note back, and the helper tells no page
what it is holding.

**Health information.** The helper processes health information transiently on
the clinician's device and does not collect, transmit, sell or share it. There
is no account, no identifier and no usage data.

**Privacy policy URL.** The store requires a public URL. This repository does
not contain one, and inventing a domain would be worse than leaving this
unfinished: **Needs Thomas** — publish a policy at an address GPTDoc controls,
saying the same as the paragraphs above, and enter that URL in both stores.

**Limited Use.** The helper's use of information is limited to the single
purpose above. It transfers nothing to third parties, uses nothing for
advertising, and no human reads what it holds.

## Screenshot checklist

The stores accept PNG or JPEG at 1280×800 or 640×400, at least one and up to
five; the first is the one shown in search. Take these against a stand-in EMR
with a **fictional patient and a synthetic note** — no real chart, no real
name, no real health number.

- [ ] Panel open beside a web EMR, showing the patient name, visit date and
      "forgets in 15 minutes", with the Insert buttons visible.
- [ ] The result of pressing Insert: the note typed into a chart field, with
      the panel's "Inserted" mark visible.
- [ ] The right-click menu in a pop-up EMR window: "GPTDoc EMR helper", the
      patient line, "Insert whole note", and the section lines.
- [ ] The empty state: "No note is held" and the instruction to press Send to
      EMR helper in GPTDoc.
- [ ] Optional: GPTDoc's own "Send to EMR helper" button on a signed note.

Also needed for the Chrome listing:

- [ ] Store icon 128×128 (the extension's `icons/icon-128.png` is acceptable).
- [ ] Optional small promo tile 440×280.
- [ ] A 16:9 or 4:3 feature graphic is not required for an extension.

## Before submitting: needs Thomas

These are the steps this repository cannot do. They need the product owner's
accounts, money and signature.

1. **Chrome Web Store developer account — Needs Thomas.** Sign in to the
   [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
   with the Google account GPTDoc should own the listing. Register as a
   developer and pay the one-time **US$5** registration fee. Verify the contact
   email and accept the developer agreement. A verified publisher name and
   support email are asked for on the listing.
2. **Privacy policy URL — Needs Thomas.** Publish the privacy section above at
   an address GPTDoc controls and enter it on the listing and in the privacy
   form. This repository deliberately names no domain.
3. **Chrome listing — Needs Thomas.** Create the item, paste the name, summary
   and description above, choose Productivity, add the screenshots, and answer
   the permission questions with the table above. Upload
   `dist/gptdoc-emr-helper-<version>.zip`; do not upload the `extension/` folder
   itself, because it is the development manifest.
4. **Chrome review — Needs Thomas.** Submit for review. Health-adjacent
   extensions and broad optional host permissions draw questions: answer with
   the justifications above, and say plainly that the helper types only where
   the clinician points it and sends nothing anywhere. Do not ask for
   expedited review.
5. **Edge Add-ons partner account — Needs Thomas.** Sign in to the
   [Microsoft Partner Center](https://partner.microsoft.com/dashboard/microsoftedge)
   with the Microsoft account GPTDoc should own the listing, enrol in the Edge
   program (no fee), and create the extension. The same zip is accepted; Edge
   can import the Chrome listing copy. Edge has never been tried with this
   helper, so the listing must not claim it has.
6. **Publish is a separate press.** Approval does not publish. After approval,
   Thomas decides the release date; this repository does not publish, and
   nothing here should be read as having done so.
7. **A live EMR test — Needs a clinician.** Before a clinic relies on it: use
   the helper in that clinic's EMR, in a test chart, for each kind of field the
   note goes into, then save the chart and read what was saved. The stand-in
   pages in this repository are not OSCAR, Juno, TELUS CHR or Med Access.

## Version and updates

Bump `version` in **both** `extension/manifest.json` and
`extension/manifest.production.json`; `npm run check:extension` fails if they
disagree or if the production manifest has drifted in any other way. Every
store upload needs a version higher than the last.
