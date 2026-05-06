
# What to build next

You said "all four" — so here's a sequenced roadmap, biggest-impact-first. Pick a phase and I'll implement it. Each phase is 1 message of work.

## Phase 1 — Polish & reliability (foundation, ~1 pass)

Tightens what's already there so the rest looks pro.

- Loading skeletons + empty states on every dashboard view (you have the components, only ~3 views use them)
- Global error toasts on every Supabase call (standardize via a `safeQuery` helper)
- Mobile pass: data-dense tables → card layout under `md:` (problems, prescriptions, claims, labs)
- Command palette (`⌘K`) — jump to any patient, view, or action
- Global search (patients, notes, meds) in the top bar
- Session timeout banner with "stay signed in" countdown

## Phase 2 — AI-native workflows (biggest "wow")

- **Ambient scribe**: live mic in encounter → streaming transcript → auto-SOAP + ICD/CPT suggestions on stop. Reuses `voice-to-note` + `ai-coding-suggestions`.
- **AI inbox triage**: classify portal messages (clinical / admin / refill / billing), suggest reply, route to task. New edge function + new column on `portal_messages`.
- **AI pre-charting**: on opening a scheduled appointment, generate a one-paragraph "what to know" brief from prior notes, labs, meds, problems.
- **Auto-draft patient replies**: button in portal messages that drafts a reply in your voice; you edit + send.

## Phase 3 — Revenue cycle depth

- **Real-time eligibility at scheduling**: call `verify-eligibility` when an appointment is booked; show coverage + copay inline.
- **Claim scrubber rules engine**: configurable rules table (missing modifier, dx-cpt mismatch, NPI check) run before submission; block + suggest fix.
- **Denial worklist + AI appeal letters**: ERA denials surface as tasks; one-click generates an appeal letter PDF.
- **Patient payment plans + autopay** (simulated; real Stripe later): schedule installments, auto-charge stub, statement integration.

## Phase 4 — Patient engagement

- **Two-way SMS** via edge function (Twilio secret) — appt confirms, recall, ad-hoc.
- **Automated recall campaigns** — rules ("annual physical 11mo since last visit") → batched outreach.
- **Pre-visit questionnaires** — patient fills on portal, answers auto-populate HPI/ROS in the SOAP note.
- **Reviews/reputation** — post-visit survey → if 5★ prompt Google review, if low route to practice manager.

## Phase 5 — Specialty + multi-provider depth

- Specialty packs (cardiology / peds / behavioral health / derm): tailored templates, order sets, quality measures.
- Provider productivity dashboard: RVU, panel size, cycle time, no-show rate per provider.
- Staff role workflows: front-desk check-in queue, biller worklist, MA rooming flow.

## Phase 6 — Compliance hardening

- Access reviews (quarterly prompt for admins to re-attest user roles)
- Break-the-glass audit: emergency access logged + reviewed
- Encryption-at-rest documentation page, BAA-ready settings checklist
- Failed-login lockout + IP allowlist option per practice
- Audit log immutability (append-only via trigger)

---

## Recommendation

Do **Phase 1** first (1 pass — makes the whole app feel solid), then **Phase 2** (the demo-winning AI features). Phases 3–6 after that, in any order.

Reply with a phase number (or "1 then 2") and I'll build it.
