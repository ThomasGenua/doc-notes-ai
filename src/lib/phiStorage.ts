/**
 * Patient data held in the browser, and getting rid of it at sign-out.
 *
 * Several features store clinical records in localStorage rather than in the
 * database. That has consequences the UI does not show: the data is confined
 * to one browser, absent from the audit trail, outside RLS, and — the reason
 * this module exists — **it survives logging out**. A clinician who signs off
 * a shared workstation leaves patient names, pharmacogenomic results and
 * PROM scores sitting in the browser for whoever sits down next, readable
 * from the developer console without any credential at all.
 *
 * Clearing on sign-out is a mitigation, not the fix. The fix is to move these
 * records into Postgres where the audit triggers and RLS already are; that is
 * a per-feature migration with real schema behind it, and until it happens
 * this list is the honest inventory of what is exposed. `docs/audit-trail.md`
 * records the same thing in prose.
 *
 * Anything added to localStorage that can identify a patient belongs here.
 */

interface PhiStore {
  key: string;
  /** What is in it, in enough detail to judge the exposure. */
  holds: string;
}

export const PHI_BROWSER_STORES: readonly PhiStore[] = [
  { key: 'ehr_pgx_panels_v1', holds: 'patient name and pharmacogenomic results' },
  { key: 'lov_proms_v1', holds: 'patient name and PROM scores' },
  { key: 'direct_messages_v1', holds: 'clinical message subjects, bodies and correspondents' },
  { key: 'care_gap_campaigns_v1', holds: 'patient names and their outstanding care gaps' },
  { key: 'education_assignments_v1', holds: 'patient names, diagnoses and assigned handouts' },
  { key: 'ehr_devices_v1', holds: 'patient names and device serial numbers' },
  { key: 'ehr_device_readings_v1', holds: 'device readings (no longer written; cleared for old installs)' },
  { key: 'letter_templates_v1', holds: 'letter drafts, which carry merged patient detail' },
  { key: 'pdf_export_history', holds: 'patient names and what was exported for them' },
  { key: 'ehr_search_history', holds: 'search terms, which in this app are usually patient names' },
  { key: 'ehr_saved_searches', holds: 'saved searches, same' },
] as const;

/**
 * Keys that are safe to keep across sessions.
 *
 * Listed rather than merely omitted so that a reviewer can see the whole
 * partition and judge it, instead of having to prove a negative about every
 * key the app writes.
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
 * Removes every store holding patient data.
 *
 * Deliberately tolerant: one key failing must not stop the rest being
 * cleared, because a partial purge is what leaves the sensitive one behind.
 */
export function clearPhiBrowserStorage(): void {
  for (const store of PHI_BROWSER_STORES) {
    try {
      localStorage.removeItem(store.key);
    } catch {
      // Storage disabled or full. Nothing useful to do, and throwing here
      // would abort a sign-out.
    }
  }
}
