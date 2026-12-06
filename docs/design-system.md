# GPTDoc design system

GPTDoc uses the same typography, icon shapes and colour roles across the public site, authentication, doctor and admin-staff workspaces, and superadmin portal. The source of truth is `src/index.css`. Tailwind exposes the tokens to components.

| Role | Light | Dark | Use |
| --- | --- | --- | --- |
| Canvas and ink | `#F8F8F1` / `#142F2C` | `#102320` / `#F0F7EE` | Pages and reading surfaces |
| Primary action | `#006B58` on white, or white on teal | `#69E6BB` with `#103028` | Links, selection, main actions |
| Secondary text | `#475E55` | `#BACBBD` | Descriptions, field hints, dates |
| Brand pigments | Mint `#56E9BC`, apricot `#FF9878`, sunflower `#FFD166`, violet `#AD9AF5` | Same | Illustrations and solid icon chips with dark ink |

Use the matching `*-wash` and `*-ink` tokens for tinted text panels in either theme. Mint identifies documentation, apricot signals activity, sunflower highlights the clinical day and violet groups assistant tools. Reserve semantic success, warning, info and destructive tokens for real states. Pair them with explicit labels or icons.

## Type and shape

Poppins is the single interface typeface, self-hosted from `@fontsource/poppins` (Latin). Both `font-sans` and `font-display` use it, falling back to system UI fonts. Use light (300) for the landing lead, regular (400) for body text, medium (500) for labels, buttons and navigation, and semibold (600) for headings, prices and key figures. Existing bold utilities also resolve to 600; no heavier face is shipped.

Use 12–14 px for metadata, 14–16 px for UI and clinical text, and 24–32 px for workspace titles. Keep body line-height around 1.6 and heading tracking at −0.01em. The public hero scales with its text column (up to 72 px); let longer translations wrap at word boundaries. The landing shell uses the same font files with `font-display: optional` to avoid a late layout shift; other routes use `swap`. PDF and email typography are independent.

Use 12 px form corners, 20 px cards, 28 px dialogs and fully rounded buttons. Use the card shadow for resting surfaces and the elevated shadow for layered panels. Keep interactive targets at least 40 px square. Keep the keyboard focus ring visible against surfaces on either side.

## Motion and illustration

Use the cross and stethoscope wordmark, Lucide icons in rounded chips and inline signal-line artwork. Interactive cards can lift 2 px, controls can depress slightly and page sections can enter over 320 ms. The hero mesh drifts over 12 seconds and shares the tour's pause control. Dialogs fade in over 150 ms. With reduced motion, show the static artwork and allow manual navigation. Keep recording, consent, editing and attestation surfaces steady.
