import { loadOntarioIndex, snapshotAgeDays, snapshotNotice, MAX_SNAPSHOT_AGE as MAX_AGE_DAYS } from '../src/clinical/ontario-formulary.js';

/**
 * Reports the age of the bundled Ontario formulary snapshot so a stale release
 * fails visibly instead of degrading every ODB badge to "outdated".
 *
 * This script never fetches anything. Refreshing the asset is a deliberate,
 * reviewed step documented in docs/heidi-openevidence-capabilities.md and
 * docs/ontario-formulary.md.
 */
const REFRESH =
  'refresh server/assets/ontario-formulary.json.gz from the ministry release; see docs/heidi-openevidence-capabilities.md';

try {
  const index = await loadOntarioIndex();
  const age = snapshotAgeDays(index.effective, new Date());
  const products = Object.keys(index.products).length;
  const ageLabel = Number.isFinite(age) ? `${age} Ontario calendar day(s) old` : 'age unreadable';
  console.log(
    `Ontario formulary snapshot: effective ${index.effective}; edition ${index.edition}; ${products} products; ${ageLabel}.`,
  );

  if (!Number.isFinite(age)) {
    console.error(`The effective date (${JSON.stringify(index.effective)}) is not a usable date. ${REFRESH}`);
    process.exitCode = 1;
  } else if (age < 0) {
    console.error(`The snapshot is dated ${Math.abs(age)} day(s) in the future (limit ${MAX_AGE_DAYS}). ${REFRESH}`);
    process.exitCode = 1;
  } else if (age > MAX_AGE_DAYS) {
    console.error(`The snapshot is ${age} Ontario calendar days old (limit ${MAX_AGE_DAYS}). ${REFRESH}`);
    process.exitCode = 1;
  } else {
    const notice = snapshotNotice(index.effective);
    if (notice.state === 'refresh') console.warn('Renew before end of ' + notice.lastUsable + ' (Ontario). ' + REFRESH);
    process.exitCode = 0;
  }
} catch {
  console.error(`The Ontario formulary snapshot could not be loaded or is malformed. ${REFRESH}`);
  process.exitCode = 1;
}
