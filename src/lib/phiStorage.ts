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
 * sole custodian of. **For most of these it is.** Deleting a clinician's only
 * record of a patient's HLA-B*5701 status is a worse outcome than the exposure
 * it prevents: the exposure needs someone with access to the machine, while
 * the loss happens every time anyone signs out. So the two cases are separated
 * here and only one of them is purged.
 *
 * The real fix for the rest is to move them into Postgres, where the audit
 * triggers and RLS already are; each is a migration with schema behind it.
 * Until a store has been migrated it stays in RETAINED, exposed and honest
 * about it. `docs/audit-trail.md` records the same thing in prose.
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
] as const;

/**
 * Exposed, and deliberately **not** deleted at sign-out.
 *
 * The browser is the only custodian of these. Purging them would destroy
 * clinical records with no copy anywhere else, which is why the entries carry
 * the reason as well as the contents — nobody should move one of these into
 * PURGED_BROWSER_STORES without first giving it a home in the database.
 */
export const RETAINED_BROWSER_STORES: readonly PhiStore[] = [
  { key: 'letter_templates_v1', holds: 'letter drafts carrying merged patient detail — the only copy' },
] as const;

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
  'selected_country',
  'gptdoc-lang',
  'default_pdf_template',
  'favorite_pdf_templates',
  'reminder_settings',
  'vaccine_lots_v1', // clinic inventory: lot numbers and counts, no patient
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
}
