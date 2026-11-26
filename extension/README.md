# GPTDoc EMR helper

A browser extension for Chrome (and, untried, Edge). It types a signed GPTDoc
note, or one section of it, into the field a clinician clicks in a web EMR.

It replaces copy, switch tab, paste, switch back, copy the next section. It
does not replace reading the note in the EMR and confirming it in GPTDoc:
the helper is a way of typing, not an interface, and the EMR stays the system
of record.

## What it does

1. In GPTDoc, on a signed note, **Send to EMR helper** hands the helper the note
   as formatted for the practice's EMR, and the note's own sections. The button
   is only there when the helper is installed.
2. In the EMR tab, the helper's toolbar button opens its side panel. The panel
   says whose note is held, for which visit, and until when.
3. The clinician clicks into a field in the EMR and presses **Insert** for the
   whole note or for one section. The text is typed at the caret. The panel
   marks what has been typed.
4. The note is forgotten after 15 minutes, when **Clear** is pressed, when
   another note is sent, when the clinician signs out of GPTDoc, and when the
   browser closes.

In a pop-up window there is no toolbar and no side panel, and OSCAR and Juno
open the chart in one. There, right-click the field and choose
**GPTDoc EMR helper**, then the whole note or a section. The first line of that
menu names the patient. A menu has nowhere to put a message, so this way is
silent: if nothing appears in the field, nothing was typed, for one of the
reasons the panel would have given (read-only, not a text field, too short for
the text).

A note that has corrections is sent whole, with the corrections after the
signed text, and without sections: a section typed on its own would leave the
corrections out. GPTDoc applies the same rule to copying one section.

## What it does not do

These are properties of the code, and `src/lib/emrHelperExtension.test.ts`
fails if one of them stops being true.

- **It sends nothing anywhere.** There is no server. Nothing in this folder
  makes a network request, and the test reads every shipped file to check.
  What it holds leaves it one way: as text typed into the field the clinician
  chose.
- **It reads nothing from the EMR.** The function that runs in the EMR page
  finds the field with the caret, types, and answers with one word (`inserted`,
  `no-field`, `refused`, `too-long` or `frame`). No page content comes back.
- **It does not use the clipboard.**
- **It writes nothing to disk.** The held note is in `chrome.storage.session`:
  memory only, gone when the browser closes, and not readable by a script
  running in a page.
- **It logs nothing.**
- **It gives nothing back to GPTDoc** except "I am here" and "taken" or "not
  taken".
- **It takes a note only from GPTDoc.** The script that listens is registered
  for GPTDoc's addresses only, and the background script checks where each
  message came from for itself.
- **It never types into GPTDoc**, into a password box, a read-only or disabled
  field, a field that is not for text, or a field too short for the text
  (pasting would cut the note short without saying so; the helper types nothing
  and says so).

## Where it is allowed to type

It is installed with access to no site. The browser's list of what it can do
says so.

- Pressing the toolbar button on a tab, or choosing a line of its right-click
  menu, lets it type into that tab until the tab moves to another site. That is
  the browser's `activeTab` rule; nothing is kept.
- After typing that way, the panel offers **Always allow the helper on**
  the site. Pressing it makes the browser ask its own question. If the
  clinician agrees, the toolbar button no longer has to be pressed first on
  that site. It can be taken back at any time in the browser's extension
  settings.

It never asks for more than the one site in front of it.

## What it works with

Web EMRs, in Chrome 116 or later: plain text boxes, one-line fields, rich-text
editors, editors that are a frame of the same site, and fields inside web
components. Edge is built on the same engine and is expected to behave the
same; it has not been tried there.

It cannot reach:

- **Desktop EMRs.** PS Suite and Accuro are programs, not web pages, and a
  browser extension cannot type into them. Use Copy in GPTDoc.
- **A field inside a frame served by a different site** from the page around
  it. The panel says so; use Copy for that field.

It may not suit:

- **A field that stops being a field when the click goes elsewhere**, where the
  page turns it back into plain text as soon as the side panel is pressed. The
  panel will say no field was clicked. The right-click menu is the thing to try
  there, since it is used on the field itself.

**It has not been tried against a live EMR.** It is tested on stand-in pages
with the same kinds of field (see below). Before a clinic relies on it, someone
has to try it in that clinic's EMR, in a test chart, and look at what was
saved.

## Install it (for trying it out)

`manifest.json` in this folder is the **development** manifest: it names GPTDoc
at `gptdoc.ai` and on `localhost` ports 4173, 5173 and 8081, so the helper can be
tried against a development copy of GPTDoc. There is no compile step for
loading the folder this way.

1. Open `chrome://extensions` (Edge: `edge://extensions`).
2. Turn on **Developer mode**.
3. **Load unpacked**, and choose this `extension` folder.
4. Pin **GPTDoc EMR helper** to the toolbar (the puzzle-piece menu).
5. Reload any GPTDoc tab that was already open. The helper only starts
   listening to a page when the page loads.

Clinicians cannot be asked to do that. For a clinic the store package is built
and published (below), so it can be installed from the store or by the clinic's
IT.

## Build the store package

A store upload must not carry the development manifest: with those origins in
it, any program serving a page on the localhost ports could hand the helper text
under a patient's name. There are two manifests and a script that checks the
difference between them.

| File | What it is for |
| --- | --- |
| `manifest.json` | Development. What **Load unpacked** reads, localhost included. |
| `manifest.production.json` | The store manifest. The same, with the localhost origins and the plain-HTTP optional permission removed. |
| `build.mjs` | Validates both and writes the zip. Plain Node, no dependencies. |

```
npm run check:extension   # validate only; writes nothing; exits non-zero on any problem
npm run build:extension   # writes dist/gptdoc-emr-helper-<version>.zip
```

The check parses both manifests, fails if their versions or any field other than
the origins disagree, fails if the production manifest still names `localhost`,
`127.0.0.1` or a plain `http://` address, and fails if any file named by either
manifest, by the panel page or by an `import` is missing. The zip holds only
what the browser loads: `manifest.json` (the production one, renamed),
`background.js`, `content/`, `lib/`, `panel/` and `icons/`. It leaves out this
README, `STORE.md` and the build script. Timestamps are fixed and entries are
sorted, so the same tree gives the same bytes on the same Node.

The check runs in CI beside `check:bundle-scope`, and in
`scripts/pre-merge-check.sh`. `extension/build.test.mjs` holds both sides: the
development manifest still names localhost, the production one does not, the
version is the same in both, and `--check` passes on the committed tree.

## Publish it

The listing copy, permission justifications, privacy text, screenshot checklist
and the account steps are in [`STORE.md`](STORE.md). Publishing itself is not
something this repository can do: it needs the product owner's developer
accounts, and the steps that need a person are marked there.

1. `npm run check:extension && npm run build:extension`.
2. Upload `dist/gptdoc-emr-helper-<version>.zip` to the Chrome Web Store
   developer dashboard and to Edge Add-ons — not this folder, which is the
   development manifest.
3. Bump `version` in **both** manifests for every upload. The check fails if
   they disagree.

One thing the production manifest does not change: `lib/protocol.js` still lists
the development origins, because the build ships that file as written. The list
is the background script's second lock — it refuses to type into GPTDoc's own
pages, and checks again where a note came from — and it cannot be reached from a
localhost page, because the browser does not run the listening script there
under the production manifest. If GPTDoc moves, both lists change together
(below).

## Another address for GPTDoc

The helper listens on `gptdoc.ai`, `www.gptdoc.ai`, and the addresses a
development machine uses. A clinic that runs GPTDoc at its own address needs a
build of the helper that names it, in three places that must agree:

- `content_scripts[0].matches` in `manifest.json`
- `content_scripts[0].matches` in `manifest.production.json`
- `GPTDOC_ORIGINS` in `lib/protocol.js`

The check compares the two manifests and fails when they differ, and a test
compares the development manifest with `GPTDOC_ORIGINS`. There is no settings
page for this: an address typed into a settings page would be an address the
helper takes notes from, and that list should not be a thing a page or a
stranger can talk a clinician into changing.

## Language

The panel and the right-click menu are in English in this version. The button
and messages in GPTDoc are in all six of its languages.

## How it is put together

| File | What it does |
| --- | --- |
| `manifest.json` | What the helper asks the browser for, in development |
| `manifest.production.json` | The same for a store upload: GPTDoc's two HTTPS origins, no localhost |
| `build.mjs` | Checks the two manifests and the files they name, and writes the store zip |
| `STORE.md` | Listing copy, permission justifications, privacy text and the steps that need a person |
| `content/gptdoc-page.js` | Listens to a GPTDoc page and passes a note to the background script |
| `background.js` | Holds the note, forgets it, draws the right-click menu, types from it |
| `lib/protocol.js` | What a note must look like to be taken, and which addresses are GPTDoc |
| `lib/held-note.js` | The one held note: memory only, 15 minutes |
| `lib/insert.js` | The function that runs in the EMR page and types |
| `lib/menus.js` | The right-click menu |
| `panel/` | The side panel |

GPTDoc's side is `src/lib/emrHelper.ts` and the button in
`src/components/medical/EmrHandoffCard.tsx`.

## Tests

From the repository root.

```
npx vitest run src/lib/emrHelper.test.ts src/lib/emrHelperInsert.test.tsx src/lib/emrHelperExtension.test.ts src/lib/emrHelperPanel.test.ts
```

These run the helper's own files against a stand-in for the browser: what
counts as a note, who it is taken from, how long it is held, where it is typed
and where it is refused, and what the panel says each time.

```
node --test extension/build.test.mjs
```

This is the packaging line: the production manifest has no localhost origin,
the development manifest still does, the version agrees in both, and
`--check` passes without writing. It is part of `npm run test:diagnostics`.

```
node scripts/check-emr-helper.mjs
```

This loads the extension into a real Chromium and uses it against two pages
served from the same machine, once as shipped and once allowed on the test
sites. It is not part of the usual test runs. Its header says what it cannot
press: the toolbar button, the side panel as a side panel, the browser's own
"allow this site?" question, and the right-click menu itself.
