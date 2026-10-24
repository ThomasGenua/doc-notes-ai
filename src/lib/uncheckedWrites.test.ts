import { describe, it, expect } from 'vitest';
import { readFileSync, globSync } from 'node:fs';

/**
 * Writes that never check whether they succeeded.
 *
 * The pattern is `await supabase.from(X).update(…)` with no `{ error }`
 * destructured. Supabase does not throw on a failed query, so a try/catch
 * around it is dead code: the write fails, nothing says so, and the chart says
 * something different from what the clinician believes.
 *
 * This used to count only writes followed by a success toast within 300
 * characters — "claims success without checking". That window let two whole
 * classes through. Six writes that simply refetched afterwards, so the screen
 * snapped back to the old value with no message at all (an appointment
 * status, a psych-consult completion, a primary-insurance flag, a care-plan
 * goal, an incident status, an inventory usage row). And two that did claim
 * success, with a `logAction()` call or a second checked write sitting between
 * the write and the toast, pushing the toast past the window. So now any
 * unchecked write counts. Where silent failure is genuinely acceptable — a
 * read-receipt, a use counter, a derived alert that will be recomputed on the
 * next check — the call site says so with a `fire-and-forget:` comment and a
 * reason, and this scanner accepts that marker. Intent lives next to the
 * write rather than in a list here.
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
 * The allowlist below is now EMPTY: every write in the tree checks its error.
 * It is kept rather than deleted because the two tests it feeds are what hold
 * that line — any new unchecked write fails the build, and the fix is to check
 * the error rather than to add a line here.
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
  // Empty, and it must stay that way. Every write in the tree now checks
  // whether it succeeded before telling anyone it did.
  //
  // Reaching zero mattered most in three places. A patient filling in their own
  // intake — history, allergies, medications — was told it had been submitted
  // while nothing was stored, so they arrived believing the clinic held
  // information it had never seen and the clinician saw an empty intake with no
  // reason to ask again. Two separate screens escalated a patient to
  // psychiatric consult and reported it sent without checking either of the two
  // writes involved. And a recall list — the record of who is overdue for care
  // and who has been chased — accepted "contacted", "scheduled" and "dismissed"
  // unchecked on every one.
  //
  // The rest were workflow and billing: forms whose builder contents vanished
  // on a failed save, stock counts that stayed high after supplies were used,
  // claims written off while still open, payments recorded against a balance
  // that never moved.
};

const WRITE = /await supabase\s*\n?\s*\.from\([^)]*\)\s*\n?\s*\.(update|insert|delete|upsert)\(/g;

function uncheckedWrites(source: string): number {
  let count = 0;
  for (const match of source.matchAll(WRITE)) {
    const before = source.slice(Math.max(0, match.index! - 140), match.index!);

    // Destructured an error on this statement — checked.
    if (before.includes('error')) continue;
    // Declared, with a reason, as a write whose failure is acceptable.
    if (before.includes('fire-and-forget')) continue;
    count++;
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
