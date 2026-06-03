
# Plan: 9 high-value upgrades

Large scope — will ship in 4 batches so each batch is reviewable. After each batch I'll pause for "go" before starting the next.

---

## Batch A — Security & Compliance (#1–#3)

**1. Realtime channel authorization**
- Migration adds RLS on `realtime.messages` scoping subscriptions by `auth.uid()` matching the `physician_id` encoded in the topic (e.g. `physician:{uuid}:appointments`).
- Update existing realtime subscribers (`appointments`, `tasks`, `clinical_alerts`, `lab_orders`) to subscribe to their physician-scoped topic.
- Note: `realtime` schema is normally write-locked; if the migration is rejected, I'll output the exact SQL and dashboard steps for you to paste.

**2. Audit log integrity (append-only)**
- Trigger on `audit_logs` blocking `UPDATE`/`DELETE` from any role except `service_role`.
- Drop existing UPDATE/DELETE RLS policies if present.
- Add `audit_log_hash` column + trigger storing a SHA-256 of the prior row's hash + new row (tamper-evident chain).
- New `AuditIntegrityBadge` on Audit view showing "chain verified" / broken.

**3. Break-glass access**
- New table `break_glass_access(physician_id, patient_id, reason, expires_at, created_at)`.
- Helper function `has_break_glass(physician_id, patient_id)` checked in patient-scoped RLS policies as an OR clause.
- New `BreakGlassDialog` triggered when a physician opens a patient outside their panel: requires typed reason, 4-hour expiry, writes an `audit_logs` row tagged `BREAK_GLASS`.
- Admin view: list of recent break-glass events for review.

---

## Batch B — Clinical Safety (#4–#5)

**4. CDS firing log + suppression**
- New table `cds_rule_fires(rule_id, patient_id, encounter_id, fired_at, status, dismissed_reason, dismissed_by)`.
- Update `clinical-decision-support` edge function to write fires and skip rules already dismissed for this encounter or globally suppressed for 30 days for this patient.
- `CDSAlertCard` gains "Dismiss with reason" (reasons: not clinically relevant / patient declined / already addressed / other).
- New `CDSOverrideReport` view for QA — fires vs. dismissals by rule.

**5. Medication reconciliation gate**
- New `medication_reconciliations(patient_id, encounter_id, reconciled_by, reconciled_at, snapshot jsonb)`.
- When opening a new SOAP note, if no reconciliation exists for the patient in the last 7 days, show `MedReconciliationDialog` listing active meds with confirm/edit/discontinue actions before the note unlocks.
- Reconciliation snapshot stored for MIPS reporting.

---

## Batch C — Revenue / RCM (#6–#7)

**6. Claim scrubbing pre-submit**
- New util `src/utils/claimScrubber.ts` with rules: required fields, valid CPT format, ICD-10 format, modifier compatibility, NCCI bundling (built-in table for top ~200 pairs), payer-specific rules from existing `payers` table.
- New `claim_scrub_results(claim_id, severity, rule_code, message, resolved)` table.
- `ClaimsView` gets a "Scrub" action and a red/yellow/green badge per claim; cannot submit 837P until all errors resolved (warnings allowed with override + audit).

**7. ERA auto-posting + exception queue**
- Extend `era835Parser.ts` to match claim payments by claim# + service date + amount.
- New `era_exceptions(era_id, claim_id, reason, status, resolved_by, resolved_at)` for unmatched/short-paid lines.
- Auto-post matched payments into `claim_payments`; route the rest to a new `ERAExceptionsView`.
- "Auto-write off small balances" toggle (configurable threshold in practice settings).

---

## Batch D — Workflow (#8–#9)

**8. Inbox-zero dashboard**
- New `/app` default landing view `InboxZeroDashboard.tsx` with grouped queues (counts + click-through):
  - Results to review (`lab_results` where `reviewed_at IS NULL`)
  - Refill requests (`prescriptions` status = `refill_requested`)
  - Portal messages (unread to `physician_id`)
  - Open tasks (`tasks` due today / overdue)
  - Prior auths pending
  - Recall list overdue
- Single React Query hook per queue, polling every 30s + realtime invalidation.
- Sidebar gets an "Inbox" item at the top with total count badge.

**9. Offline-tolerant SOAP note editor**
- IndexedDB-backed draft store via a small wrapper around `idb-keyval` (one entry per `note_id`).
- `useDraftPersistence(noteId)` hook auto-saves every 5s and on blur.
- On reopen: if local draft is newer than server `updated_at`, show conflict dialog (Keep local / Keep server / Side-by-side merge).
- "Saved locally — will sync when online" indicator; auto-flush queue on `online` event.

---

## Technical details (skim)
- All new tables get `physician_id` + RLS scoped to `auth.uid()` + `GRANT SELECT, INSERT, UPDATE, DELETE ... TO authenticated` + service_role.
- All new views lazy-loaded via `React.lazy` + `<Suspense>` per the architecture rule.
- New edge functions: none required; existing `clinical-decision-support` extended in Batch B.
- Schema migrations: ~7 (one per major feature) so they're easy to revert individually.
- Memory updates after each batch.

## Out of scope (call out if you want them later)
- e-prescribing integration with real Surescripts
- HL7 v2 realtime ADT feed
- True hash-chain Merkle proof (we ship simple chained hash, not Merkle tree)
- Native mobile offline (the IndexedDB approach is web-only)

---

**Proposed batch order:** A → B → C → D. I'll stop after each batch for your go/no-go. Reply with **"go"** to start Batch A.
