# UI consistency audit

## Honest read
The design system itself is solid: `index.css` defines a full semantic token set (teal primary `174 62% 40%`, background/foreground/card/muted/border/sidebar, plus success/warning/destructive) with matching dark-mode values, radii, gradients and shadows. Landing, sidebar, and shadcn primitives all consume those tokens correctly.

The inconsistency is inside the clinical views. Two problems, both leaking foreign colors on top of the teal system:

1. **Purple accents everywhere** — the memory says "no purple," but ~20 views still hardcode `bg-purple-*` / `text-purple-*` for categorical badges (telehealth, message, wellness, referral, checked-in, etc.). Examples: `AppointmentCalendarView`, `DailyScheduleView`, `DashboardView`, `WorklistView`, `LabOrdersView`, `OrderSetsView`, `OrderSetFireDialog`, `DenialWorkqueueView`, `CareGapsWidget`, `NotificationCenter`, `PatientCommunicationLog`, `AuditLogView`, `MedicationTimelineView`, `AnalyticsView`.
2. **Raw Tailwind palette classes** — `bg-gray-*`, `text-gray-*`, `bg-blue-500`, `text-green-600` etc. sprinkled across ~91 files. They ignore theming and drift in dark mode. Worst offenders are status/badge helpers and the printable views (`PrintableAVS`, `PrintablePatientSummary` — these are print-only so gray is acceptable, but the interactive views are not).

Everything else — spacing, radius, card elevation, typography (DM Sans), sidebar, buttons — is consistent.

## Plan: single cleanup pass

### 1. Add categorical status tokens to `index.css`
Introduce semantic tokens for the categorical states currently painted purple/blue/green/orange, so views stop reaching for raw palette:
- `--info` (teal-leaning blue), `--info-foreground`
- `--category-telehealth`, `--category-message`, `--category-wellness`, `--category-referral`, `--category-checked-in`
- All derived from the teal family (analogous hues 160–200) plus warm accents pulled from existing success/warning so nothing clashes with primary. Light + dark values for each.
- Register the tokens in `tailwind.config.ts` as `bg-info`, `text-info`, `bg-category-telehealth`, etc.

### 2. Sweep the ~20 purple-using views
Replace every `bg-purple-*` / `text-purple-*` with the matching new categorical token or with `bg-accent`/`text-accent-foreground` when it's just "another state." No behavior changes.

### 3. Sweep raw palette classes in interactive views
For each `bg-gray-*`, `text-gray-*`, `bg-blue-*`, `text-green-*`, `bg-red-*` occurrence outside `Printable*.tsx`:
- Neutrals → `muted` / `muted-foreground` / `border` / `card`.
- Semantic (success/warn/error/info) → `success`, `warning`, `destructive`, `info` tokens.
Skip `PrintableAVS.tsx` and `PrintablePatientSummary.tsx` (print CSS, intentional grayscale).

### 4. Dark-mode spot check
Open Dashboard, Appointments, Worklist, Lab Orders, Care Gaps, Denial Workqueue, Analytics in dark mode and confirm no washed-out chips or unreadable badge text.

## Out of scope
- No layout changes, no new components, no copy changes.
- Landing page and shadcn primitives untouched (already clean).
- Print views left as-is.

## Technical notes
- ~20 files for the purple sweep, ~91 files touched by the palette sweep total. Mostly one-line replacements; safe to do in a single pass because it's mechanical.
- After the sweep, add a lint note to memory: "No raw Tailwind palette colors in `src/components/medical/*` — use semantic tokens."
