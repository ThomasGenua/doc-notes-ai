/**
 * Browser-local keys that hold, or once held, patient-identifiable data.
 *
 * Nothing clinical should be written to localStorage at all — it is
 * unencrypted, outside RLS, outside the audit trail, and shared by every
 * account that uses the same browser profile. Several features did it anyway,
 * and a clinic workstation is exactly where that goes wrong: sign-out left the
 * previous physician's data sitting there for whoever signed in next, on
 * hardware that is frequently shared and rarely private.
 *
 * Two groups of keys are listed here.
 *
 * Keys still in use, holding data derived from PHI:
 *   - the global search history and saved searches, which in an EHR are
 *     overwhelmingly patient names typed into the search box
 *   - the PDF export history, which references exported notes
 *
 * Keys no longer written by any code, listed so that browsers which loaded the
 * earlier build purge what they are still carrying. Removing the feature
 * stopped new writes; it did not reach back into the browsers that already had
 * data. These cover the ambient device readings, the fabricated Direct
 * messages, the PROM responses that now live in behavioral_screenings, and the
 * pharmacogenomic panels that now live in pgx_panels.
 */
const LOCAL_PHI_KEYS = [
  // Still written today.
  'ehr_search_history',
  'ehr_saved_searches',
  'pdf_export_history',

  // Retired; cleared so old browsers do not keep the data indefinitely.
  'ehr_devices_v1',
  'ehr_device_readings_v1',
  'direct_messages_v1',
  'lov_proms_v1',
  'ehr_pgx_panels_v1',
  'care_gap_campaigns_v1',
  'education_assignments_v1',
  'vaccine_lots_v1',
] as const;

/**
 * Called on sign-out. Deliberately does not touch preference-only keys
 * (theme, language, sidebar state, default PDF template) — those carry nothing
 * about a patient and clearing them would just make the app feel broken when a
 * clinician signs back in.
 */
export function clearLocalPhiCaches(): void {
  for (const key of LOCAL_PHI_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Private browsing and storage-quota errors both throw here. A failure
      // to clear one key must not prevent sign-out from completing.
    }
  }
}
