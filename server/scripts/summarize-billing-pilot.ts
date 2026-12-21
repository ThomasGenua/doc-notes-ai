import { readFile, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { summarizeBillingPilot } from '../src/release/billing-pilot.js';

try {
  const [file, ...extra] = process.argv.slice(2);
  if (!file || extra.length || (await stat(file)).size > 65536) throw new Error();
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const report = summarizeBillingPilot(JSON.parse(await readFile(file, 'utf8')), revision);
  console.log(JSON.stringify(report, null, 2));
  if (report.unresolved.length || report.environment !== 'PARTNER_SANDBOX') process.exitCode = 1;
} catch {
  console.error('Check the billing-pilot.json worksheet for this commit. No worksheet contents were logged.');
  process.exitCode = 2;
}
