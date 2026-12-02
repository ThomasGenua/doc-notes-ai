# GPTDoc design system

GPTDoc uses the same typography, icon shapes and colour roles across the public site, doctor workspace and superadmin portal. The source of truth is `src/index.css`. Tailwind exposes the tokens to components.

| Role | Light | Dark | Use |
| --- | --- | --- | --- |
| Canvas and ink | `#F8F8F1` / `#142F2C` | `#102320` / `#F0F7EE` | Pages and reading surfaces |
| Primary action | `#006B58` on white, or white on teal | `#69E6BB` with `#103028` | Links, selection, main actions |
| Secondary text | `#475E55` | `#BACBBD` | Descriptions, field hints, dates |
| Brand pigments | Mint `#56E9BC`, apricot `#FF9878`, sunflower `#FFD166`, violet `#AD9AF5` | Same | Illustrations and solid icon chips with dark ink |

Use the matching `*-wash` and `*-ink` tokens for tinted text panels in either theme. Mint identifies documentation, apricot signals activity, sunflower highlights the clinical day and violet groups assistant tools. Reserve semantic success, warning, info and destructive tokens for real states. Pair them with explicit labels or icons.

## Type and shape

Bricolage Grotesque sets headings and large numbers. DM Sans sets clinical content, forms, navigation and tables. Both variable fonts ship with the application. Use 12–14 px for metadata, 14–16 px for UI and clinical text, 24–32 px for workspace titles and 32–76 px for public display headings. Let long titles wrap. Give clinical and legal prose generous line spacing.

Use 12 px form corners, 20 px cards, 28 px dialogs and fully rounded buttons. Use the card shadow for resting surfaces and the elevated shadow for layered panels. Keep interactive targets at least 40 px square. Keep the keyboard focus ring visible against surfaces on either side.

## Motion and illustration

Use the cross and stethoscope wordmark, Lucide icons in rounded chips and inline signal-line artwork. Interactive cards can lift 2 px, controls can depress slightly and page sections can enter over 320 ms. The hero mesh drifts over 12 seconds and shares the tour's pause control. Dialogs fade in over 150 ms. With reduced motion, show the static artwork and allow manual navigation. Keep recording, consent, editing and attestation surfaces steady.
