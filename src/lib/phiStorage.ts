/**
 * Patient data held in the browser: what is exposed, and what may be deleted.
 *
 * Several features store clinical records in localStorage rather than in the
 * database. That has consequences the UI does not show: the data is confined
 * to one browser, absent from the audit trail, outside RLS, and it survives
 * logging out — so a clinician who signs off a shared workstation leaves
 * patient names, pharmacogenomic results and PROM scores readable from the
 * developer console by whoever sits down next.
 *
 * Clearing at sign-out closes that, but only for stores the browser is not the
 * sole custodian of. Deleting a clinician's only record of a patient's
 * HLA-B*5701 status is a worse outcome than the exposure it prevents: the
 * exposure needs someone with access to the machine, while the loss happens
 * every time anyone signs out. So the cases are separated here and only one of
 * them is purged.
 *
 * The real fix is to move a store into Postgres, where the audit triggers and
 * RLS already are; each is a migration with schema behind it. Every store that
 * needed that now has one, so RETAINED is empty and what remains in MIGRATED is
 * the tail: browser copies waiting on an importer to drain them. Those are
 * still exposed until it runs, which is why they are listed rather than assumed
 * gone. `docs/audit-trail.md` records the same thing in prose.
 */

interface PhiStore {
  key: string;
  /** What is in it, in enough detail to judge the exposure. */
  holds: string;
}

/**
 * Deleted at sign-out.
 *
 * Everything here is derived from, or a record about, data that lives
 * somewhere else. Losing it costs a clinician convenience, not information.
 */
export const PURGED_BROWSER_STORES: readonly PhiStore[] = [
  { key: 'ehr_search_history', holds: 'search terms, which in this app are usually patient names' },
  { key: 'pdf_export_history', holds: 'patient names and what was exported for them; the documents themselves are elsewhere' },
  { key: 'ehr_device_readings_v1', holds: 'fabricated device readings — nothing writes these any more; cleared for old installs' },
  {
    key: 'ehr_devices_v1',
    holds:
      'device registrations — the screen that wrote them is gone, since no vendor feed exists to pair against. ' +
      'Cleared for old installs',
  },
  {
    key: 'lov_proms_v1',
    holds:
      'PROM responses — these are written to behavioral_screenings now, under RLS and the audit trigger. ' +
      'Cleared for old installs',
  },
  {
    key: 'care_gap_campaigns_v1',
    holds:
      'outreach campaign log — nothing writes it any more; care gap reminders are portal_messages rows now, ' +
      'and the row is the record. Cleared for old installs',
  },
  {
    key: 'direct_messages_v1',
    holds:
      'messages composed on a screen that never transmitted them, plus two fabricated inbound results. ' +
      'Nothing writes it any more; cleared for old installs',
  },
  {
    key: 'ehr_saved_searches',
    holds:
      'saved searches, which on this app are usually patient names — these are rows in saved_searches now, ' +
      'under RLS and the audit trigger, and src/lib/savedSearches.ts imports any browser copy before the ' +
      'first read. Cleared for old installs',
  },
] as const;

/**
 * Superseded by a table, but **not** automatically movable — and so not purged.
 *
 * `pgx_panels` keys a panel to `patients(id)`. The browser store only ever held
 * a typed patient *name*, and matching genetic results to a patient by name is
 * the exact defect that migration exists to remove: two patients whose names
 * normalise alike would share genotype-driven prescribing alerts, so one
 * patient's DPYD status could suppress a fluorouracil warning on another's
 * prescription. An importer would have to do that matching to run at all.
 *
 * So this is not purged, and it is never imported automatically. Purging it
 * would destroy a clinician's only copy of a genetic result; importing it
 * automatically would attach that result to a patient nobody chose.
 *
 * Moving these needs a person to confirm each panel's patient. That screen now
 * exists — src/components/medical/LegacyPgxImportDialog.tsx, surfaced from the
 * Pharmacogenomics view whenever this key still holds anything. It shows the
 * stored name as a label, requires the clinician to search and choose the
 * patient, and removes each panel from the browser only after its row is in
 * `pgx_panels`. No patient is ever pre-selected from the stored name.
 *
 * The key stays listed here because the browser may still hold panels nobody
 * has resolved yet, and until they are resolved the exposure is real.
 */
export const MIGRATED_BROWSER_STORES: readonly PhiStore[] = [
  {
    key: 'ehr_pgx_panels_v1',
    holds:
      'pharmacogenomic panels from before the move to `pgx_panels` — the only copy, and not importable ' +
      'automatically because it carries a patient name rather than a patient id. The Pharmacogenomics ' +
      'view offers them one at a time for a clinician to import onto a chart',
  },
  {
    key: 'education_assignments_v1',
    holds:
      'education assignments from before the move to `education_assignments` — the only copy, and not ' +
      'importable automatically because each carries a typed patient name rather than a patient id. ' +
      'The Patient Education view offers them one at a time for a clinician to import onto a chart',
  },
  {
    key: 'letter_templates_v1',
    holds:
      'letter templates from before the move to `letter_templates` — the only copy. Unlike the two above ' +
      'these name no patient, so src/lib/letterTemplates.ts imports them automatically and clears the key, ' +
      'on the first open of the Letter Templates view. Listed here rather than purged because a clinician ' +
      'who never opens that view still holds the only copy',
  },
] as const;

/**
 * Exposed, deliberately **not** deleted at sign-out, and with no table behind
 * them at all.
 *
 * **Currently empty.** Every store that was here has been given a home in
 * Postgres and moved to MIGRATED_BROWSER_STORES, where an importer drains it.
 * The list stays because the category has not gone away: the next feature that
 * decides to keep clinical records in localStorage belongs here, named, until
 * someone migrates it.
 *
 * The bar for an entry is that the browser is the only custodian and nothing
 * can move the data — so purging would destroy a record with no copy anywhere.
 * Entries carry the reason as well as the contents; nobody should move one into
 * PURGED_BROWSER_STORES without first giving it a home in the database.
 */
export const RETAINED_BROWSER_STORES: readonly PhiStore[] = [] as const;

/** Everything holding patient data, whether or not it is purged. */
export const PHI_BROWSER_STORES: readonly PhiStore[] = [
  ...PURGED_BROWSER_STORES,
  ...MIGRATED_BROWSER_STORES,
  ...RETAINED_BROWSER_STORES,
] as const;

/**
 * Keys that are safe to keep across sessions.
 *
 * Listed rather than merely omitted so a reviewer can see the whole partition
 * and judge it, instead of having to prove a negative about every key the app
 * writes.
 */
export const NON_PHI_BROWSER_KEYS: readonly string[] = [
  // Tab-session rehearsal flags only; no text, chart IDs or clinician state.
  'gptdoc.practice-encounter.v1',
  'selected_country',
  'gptdoc.public.region', // Visitor-selected market, shared across sign-ins.
  'gptdoc-lang',
  'reminder_settings',
  'vaccine_lots_v1', // clinic inventory: lot numbers and counts, no patient
  'vaccine_lots_v1_handled', // a timestamp: the legacy lot store was imported or dismissed
  // Which note template and which languages the scribe is set to. A template
  // id and two language codes — no patient, and nothing said in the room.
  'scribe_preferences_v1',
  // Ordered catalog identifiers by clinician account and specialty. No visit,
  // patient, note text, measurements or completed review state is stored.
  'gptdoc.review-order.v1',
  // The clinician's own OHIP billing particulars: provider number, group,
  // specialty, MOH office. Practice identity, not patient data — the same
  // numbers printed on every claim envelope the clinic mails.
  'gptdoc.ohipProviderParticulars',
  // Which EMR the practice files notes into. A product name.
  'gptdoc.emrExportProfile',
  // Whether the scribe offers a patient's earlier signed visits as background
  // for a new note: "on" or "off". The clinician's standing choice, the same
  // for every patient, and nothing from any visit.
  'gptdoc-scribe-previous-visits',
  // Which microphone the scribe records from on this workstation. An opaque
  // device id the browser re-randomises when site data is cleared — it names a
  // piece of hardware in the room, never a patient or a clinician.
  //
  // Deliberately survives sign-out. It describes the workstation, not the
  // person sitting at it, so clearing it would make every clinician on a shared
  // machine re-pick the headset that is plugged into it — the exact chore the
  // setting exists to remove.
  'gptdoc_preferred_microphone',
  // A random token minted by this app to tell two browsers apart for review-
  // time dedup (src/lib/reviewDeviceId.ts) — never derived from hardware or
  // browser characteristics, and names no patient or clinician.
  //
  // Deliberately survives sign-out, for the same reason the microphone
  // preference above does: it describes the browser, not the person signed
  // into it, so clearing it would only cost dedup precision on the next
  // login's first note, never patient data.
  'gptdoc.review-device-id',
  // sessionStorage: this tab dismissed the two-factor setup reminder. A flag.
  '2fa_nudge_dismissed',
  // sessionStorage: "1" when a failed chunk load reloaded the tab
  // (src/lib/clientFaultShield.ts). A flag.
  'gptdoc_busy_reload',
] as const;

/**
 * sessionStorage keys holding clinical text, deleted at sign-out.
 *
 * The Evidence → CDS/treatment snippet bus (src/utils/evidenceSnippetBus.ts)
 * keeps the clinician's question and the excerpt they attached here. A tab's
 * sessionStorage survives sign-out for the life of the tab — on a shared
 * workstation, the next person's tab — and localStorage.removeItem never
 * reaches it.
 */
export const PURGED_SESSION_KEYS: readonly string[] = [
  'gptdoc.evidenceSnippet.cds',
  'gptdoc.evidenceSnippet.treatment',
  // The bus wrote these names before it was renamed; a tab opened before the
  // rename can still be carrying one.
  'lovable.evidenceSnippet.cds',
  'lovable.evidenceSnippet.treatment',
] as const;

/**
 * Removes the browser copies that can be removed without losing information.
 *
 * Deliberately tolerant: one key failing must not stop the rest being cleared,
 * because a partial purge is what leaves the sensitive one behind.
 */
export function clearPhiBrowserStorage(): void {
  for (const store of PURGED_BROWSER_STORES) {
    try {
      localStorage.removeItem(store.key);
    } catch {
      // Storage disabled or full. Nothing useful to do, and throwing here
      // would abort a sign-out.
    }
  }

  for (const key of PURGED_SESSION_KEYS) {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // As above.
    }
  }
}
