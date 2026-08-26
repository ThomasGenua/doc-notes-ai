# The ambient scribe

What the scribe does, what shapes its output, and what it deliberately does not
claim.

## Templates shape the note

`note_templates` rows can carry a `sections` array:

```json
[
  { "heading": "History",         "instruction": "What they told you", "role": "subjective" },
  { "heading": "Observation" },
  { "heading": "Impression",      "instruction": "Include a differential", "role": "assessment" },
  { "heading": "Management Plan", "role": "plan" }
]
```

A template with sections drives generation. A template without them is a
fill-in template: the `subjective`/`objective`/`assessment`/`plan` columns are
boilerplate the note editor pastes into the textarea, which is all a template
could do before. Every template written before this column existed reads as
`null` and keeps behaving that way.

`role` is optional and matters more than it looks. The rest of the app reads
structured fields off a note — billing reads the assessment, the after-visit
summary reads the plan. A section tagged with a role feeds those. An untagged
section is kept in full but claims nothing, because guessing that "Impression"
means assessment is how the wrong text ends up on a claim.

**The prompt is rendered on the server** (`server/src/ai/sections.ts`) and the
answer is **parsed on the client** (`src/lib/noteTemplate.ts`). They meet only
at the heading strings. `src/lib/noteTemplate.test.ts` asserts the two agree on
the SOAP default, so renaming a heading on one side fails rather than quietly
producing a note whose every section is empty.

A malformed template is rejected with a 400 rather than falling back to SOAP.
A silent fallback would return a plausible note to a clinician who selected
something else, with nothing in the result saying so.

### When the model ignores the structure

It happens. `splitByHeadings` reports every heading missing and the caller shows
the text as written, with a banner that stays on screen for as long as the note
does. The alternative — rendering the requested headings with nothing under
them — reads as a note where a clinician looked and found nothing.

Nothing is stored in `patient_notes.sections` in that case. The full text is in
`notes` either way.

## Language

Two separate choices, both optional:

| | Default | What it does |
|---|---|---|
| Spoken language | detect | Sent to the transcription model as a hint |
| Note language | follow the transcript | Fixes the language the note is written in |

They are separate because they are different questions. A clinician in Montreal
may take a history in Arabic and still need the chart in French, because the
chart is a legal record read by colleagues and a regulator. Tying the note to
the language of the audio would make the feature useless in the practices that
need it most.

99 languages, which is the transcription model's own list — not a rounded-up
number. Codes live in `server/src/ai/language.ts`; the labels the picker shows
live in `src/lib/languages.ts`, and a test asserts the two sets are equal so a
language a clinician can select is never one the server refuses.

Declaring the spoken language is a hint, not a constraint: a wrong hint is worse
than none, because the model then transcribes confidently into the wrong
language instead of working it out from the audio. That is why the default stays
detect.

Both languages are stored on the note. A reader who cannot tell which language
an encounter was held in cannot judge the note against its transcript.

## Revising a note

`refine-note` takes the note, the transcript it was written from, and a
free-text instruction, and returns the whole revised note.

The transcript goes with the request so the model revises against the source
rather than against its own previous answer — without it, each round drifts
further from what was said. If the instruction asks for something the source
does not support, the model is told to add a `NOT APPLIED:` line instead of
inventing it; `splitRefusal` lifts that out of the note text before it is shown,
so it cannot be mistaken for, or filed as, clinical content.

Nothing is applied until a clinician has read a diff and accepted it. That is
why the whole note comes back rather than a patch — a patch is not reviewable.

`Regenerate` and `Revise` are different operations and are labelled as such:
regenerate throws the note away and writes a new one from the transcript;
revise keeps it and changes what you asked for.

## Installing to a phone

`public/manifest.webmanifest` plus `public/sw.js` make the app installable to a
home screen. This is a progressive web app, **not** a native iOS or Android
app — there is no App Store build, no push notification support, and no
background audio capture.

The service worker's cache is an **allowlist**: content-hashed build assets and
the empty app shell, and nothing else. The obvious way to write it — cache
everything except the API — is one deployment change away from caching patient
data, because a reverse proxy putting the API on the app's own origin is an
ordinary thing to do and nothing in the worker would notice. CacheStorage
survives sign-out, is readable from the developer console, and is not covered by
the localStorage purge in `src/lib/phiStorage.ts`.

`src/lib/serviceWorker.test.ts` evaluates the real `sw.js` and checks the
allowlist against the paths that would exist under a same-origin API. Sign-out
also posts `clear-caches` to the worker — redundant by construction, which is
the point.

## What this still does not do

- **Acoustic diarization.** Speaker labels are inferred from the transcript
  text by a second model pass, not from the audio. A single microphone with no
  channel separation cannot do better, and the UI presents the labels as
  approximate. See the comment on `diarize-transcript` in
  `server/src/ai/registry.ts`.
- **A native mobile app.** See above.
- **Licensed guideline content.** `EvidenceView` returns model-generated
  answers with citations. It is not a licensed feed from BMJ, NICE or
  HealthPathways, and does not claim to be.
