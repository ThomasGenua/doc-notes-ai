import { describe, it, expect } from 'vitest';
import { readFileSync, globSync } from 'node:fs';

/**
 * Writes that report success without checking whether they succeeded.
 *
 * The pattern is `await supabase.from(X).update(…)` with no error check,
 * followed by `toast.success(…)`. The write fails, the clinician is told it
 * worked, and the chart says something different from what they believe.
 *
 * It is not hypothetical. Fixed while this test was written:
 *
 *   * PatientMergeDialog moved a duplicate patient's records table by table,
 *     unchecked, and then DELETED the source patient — also unchecked. A failed
 *     move followed by a successful delete destroyed immunizations, documents
 *     and problems while reporting a successful merge.
 *   * RoleManagementView granted and revoked permissions optimistically. A
 *     failed revoke left the screen showing access removed and the database
 *     still granting it.
 *   * PrescriptionFormView did not check the two rows that record a prescriber
 *     overriding a drug-allergy alert — so the drug could reach the patient
 *     while the evidence the risk was acknowledged silently failed to exist.
 *   * MedicationReconciliationView wrote the reconciled medication list
 *     unchecked, so a failure left the old medications on the chart.
 *   * LabFormView, LabResultsView, ReferralTrackingView.
 *   * TemplateManagementView saved, deleted and re-defaulted templates without
 *     checking any of the four. A failed save reported "Template created" and
 *     the clinician found the template — and the AI sections they had just
 *     built — missing on their next visit, with nothing saying why.
 *
 * This test holds the line at the rest. The allowlist below is the inventory of
 * sites not yet fixed, exactly as src/lib/phiStorage.ts inventories browser
 * storage: it may only shrink. A new unchecked write fails the build, and the
 * fix is to check the error rather than to add a line here.
 */

/**
 * Known-unfixed sites, by file and count. Shrink this; do not grow it.
 *
 * Ordered by how much a silent failure costs. Everything left is scheduling,
 * templates, billing workflow and inventory — real, but recoverable and
 * visible on the next read. The clinical-record and access-control paths are
 * done.
 */
const KNOWN_UNCHECKED: Readonly<Record<string, number>> = {
  'components/medical/AppointmentRemindersView.tsx': 1,
  'components/medical/BehavioralHealthView.tsx': 1,
  'components/medical/BhmCaseloadView.tsx': 3,
  'components/medical/DenialWorkqueueView.tsx': 1,
  'components/medical/ERAImportView.tsx': 1,
  'components/medical/EvidenceView.tsx': 1,
  'components/medical/FHIRSubscriptionsView.tsx': 1,
  'components/medical/FormBuilderView.tsx': 4,
  'components/medical/InventoryManagementView.tsx': 2,
  'components/medical/MedicationFavoritesView.tsx': 3,
  'components/medical/NotificationCenter.tsx': 1,
  'components/medical/OnboardingChecklist.tsx': 1,
  'components/medical/PatientsListView.tsx': 2,
  'components/medical/PaymentPlanView.tsx': 2,
  'components/medical/PaymentPostingView.tsx': 1,
  'components/medical/PortalMessagesView.tsx': 1,
  'components/medical/PriorAuthView.tsx': 1,
  'components/medical/PsychConsultsView.tsx': 1,
  'components/medical/RecallManagementView.tsx': 2,
  'components/medical/RiskStratificationView.tsx': 1,
  'components/medical/TelehealthView.tsx': 1,
  'components/medical/WaitlistView.tsx': 1,
  'components/portal/PatientIntakeForms.tsx': 1,
};

const WRITE = /await supabase\s*\n?\s*\.from\([^)]*\)\s*\n?\s*\.(update|insert|delete|upsert)\(/g;

function uncheckedWrites(source: string): number {
  let count = 0;
  for (const match of source.matchAll(WRITE)) {
    const before = source.slice(Math.max(0, match.index! - 140), match.index!);
    const after = source.slice(match.index! + match[0].length, match.index! + match[0].length + 400);

    // Destructured an error on this statement — checked.
    if (before.slice(-140).includes('error')) continue;
    // Followed by a success toast with no error handling in between.
    if (/toast[.(]/.test(after.slice(0, 300)) && !after.slice(0, 120).includes('error')) count++;
  }
  return count;
}

describe('writes that claim success', () => {
  const files = globSync('src/**/*.tsx', { cwd: process.cwd() });

  it('scans a real tree', () => {
    // Without this the test passes by finding nothing, which is how a check
    // that walks a directory quietly stops checking.
    expect(files.length).toBeGreaterThan(100);
  });

  it('has no unchecked write outside the known list', () => {
    const found: Record<string, number> = {};
    for (const file of files) {
      const n = uncheckedWrites(readFileSync(file, 'utf8'));
      if (n > 0) found[file.replace(/^src\//, '')] = n;
    }

    const unexpected = Object.entries(found).filter(
      ([file, n]) => (KNOWN_UNCHECKED[file] ?? 0) < n,
    );

    expect(
      unexpected,
      'New write(s) that report success without checking the error. Destructure ' +
        '`{ error }` and tell the clinician when it fails — do not add the file to ' +
        'KNOWN_UNCHECKED.',
    ).toEqual([]);
  });

  it('the known list only shrinks', () => {
    // A file that has been cleaned up must come off the list, or the list stops
    // describing anything and the guard above goes slack.
    const stale: string[] = [];
    for (const [file, expected] of Object.entries(KNOWN_UNCHECKED)) {
      const path = `src/${file}`;
      const actual = files.includes(path) ? uncheckedWrites(readFileSync(path, 'utf8')) : 0;
      if (actual < expected) stale.push(`${file}: listed ${expected}, found ${actual}`);
    }

    expect(stale, 'Fixed sites are still listed in KNOWN_UNCHECKED — lower the counts').toEqual([]);
  });

  it('the clinical-record and access-control paths are clean', () => {
    // Named explicitly rather than left to the aggregate, because these are the
    // ones where a silent failure reaches a patient rather than a workflow.
    for (const file of [
      'src/components/medical/PrescriptionFormView.tsx',
      'src/components/medical/PatientMergeDialog.tsx',
      'src/components/medical/RoleManagementView.tsx',
      'src/components/medical/MedicationReconciliationView.tsx',
      'src/components/medical/LabFormView.tsx',
      'src/components/medical/LabResultsView.tsx',
      'src/components/medical/ReferralTrackingView.tsx',
    ]) {
      expect(uncheckedWrites(readFileSync(file, 'utf8')), file).toBe(0);
    }
  });
});
