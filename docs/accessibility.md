# Accessibility

The pilot's screens and public pages are checked against **WCAG 2.1 levels A and AA** with axe (`@axe-core/playwright`), in the build a clinic receives. Ontario's accessibility standard (AODA, Integrated Accessibility Standards) refers to the same WCAG guidelines.

`e2e/accessibility.spec.ts` checks:

- **The public pages:** landing, sign-in, sign-up, privacy, terms, Find a doctor and the practice encounter.
- **Every pilot screen, signed in:** dashboard, daily schedule and its booking dialog, patients, the scribe, notes, vitals, End of Day, referral letters, work and school notes, Settings, Security.
- **The chart and what opens from it:** the patient chart, its saved letters, each clinical workflow tab (pre-visit intake, original PDF forms with the shared form library, medication comparison, ask this chart, results follow-up), a note before and after signing, and End of Day with the results worklist open.
- **The clinic day on a phone (390px).**
- **The main screens in the dark theme.**

It fails on any violation. Reverting the primary colour to its old shade fails it.

## What the first run found, and what changed

| Found | Changed |
|---|---|
| **The brand teal gave white text 3.0:1** on every button and selected state; AA needs 4.5:1. The teal as text on its own tint was 2.7:1. | `--primary` is 29% lightness instead of 40% (light theme): white on it 5.3:1, the teal on its 10% tint 4.6:1. Same hue and saturation. |
| **Status colours under 3:1 with white text**: "Approved" (success), "Checked In" (info), "In Room" (warning). Warning as text was 2:1; red allergy chips 4.1:1. | Light theme: `--success` 30%, `--info` 33%, `--warning` 30%, `--destructive` 45% lightness. Each carries white text and works as text on its own tint at 4.5:1 or more. |
| **Red text on the dark background was 3:1** (allergy chips, the emergency notice on Find a doctor). | Dark theme `--destructive` is lighter (65%) with dark text on it as a fill, as dark-theme primary already was. |
| **Five controls with no name**: the two show/hide password buttons and the two-factor switch on Security, the specialty selects and the email field on Settings, two number fields on Security. | Each has a label or an `aria-label` (translated). The password buttons also say whether they are pressed. |
| **The day's schedule and the login history could not be scrolled from a keyboard**: their scroll regions had nothing focusable in them. | `ScrollArea` takes `viewportProps`; both pass `tabIndex={0}` and a label, with a visible focus ring. |
| Smaller contrast misses: the notes filter counts at 70% opacity, the landing page's call-to-action subtitle at 80% white, the hero badge on a tinted circle, the active tour step's subtitle, the two-factor warning line. | Full-strength text, or a background that gives it 4.5:1. |

## What the clinic-workflow screens added

Checking the chart and the note for the first time found:

| Found | Changed |
|---|---|
| **Inactive chart tabs at 4.3:1**: muted text on the muted tab strip. | Light-theme `--muted-foreground` is 42% lightness instead of 45%: 4.8:1 on the muted surface, 5.5:1 on white. |
| **The green "Approved" badge at 4.4:1** in the light theme and 4.2:1 in the dark theme, as text on its own tint. | Light `--success` is 28%. Dark `--success` is 46% with dark text on it as a fill, like dark destructive: 5.3:1 as text on its tint. White on the old dark green was 3.6:1. |
| **The selected workflow tab at 4.4:1 under the pointer**: the standard button lightened to 90% on hover. | The hover is 95%, as the larger "medical" button already was: 4.8:1. |
| **Two buttons and a dropdown with no name**: every notification's close button, the delete button on an unsigned note, and the chart's Gender dropdown, whose label pointed at an id it did not have. | Translated `aria-label`s ("Close", "Delete note"); the dropdown now has the id its label names. |

## What axe does not cover

Automated checks find roughly a third of WCAG failures. Still to do, by a person:

- **A screen-reader pass** (NVDA or VoiceOver) through a whole visit: book, check in, record, review, sign, hand off.
- **Keyboard-only use** of the same visit, including the recording controls and every dialog.
- **Zoom to 200% and 400%** (WCAG 1.4.4, 1.4.10) on the scribe and the note screen.
- **Screens outside the pilot** are not checked.
- **The other interface languages.** The colour fixes do not depend on language. Labels go through the same catalog as everything else, but the French screens were only partly audited.
