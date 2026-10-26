import { readFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { evaluateOntarioEvidence } from '../src/release/ontario-readiness.js';
const [file, candidate, environmentId] = process.argv.slice(2);
if (!file || !/^[a-f0-9]{40}$/.test(candidate ?? '') || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(environmentId ?? '')) {
  console.error('Usage: npm run check:ontario-readiness -- manifest.json <40-character commit> <environment-id>');
  process.exitCode = 2;
} else {
  try {
    const path = resolve(file);
    if ((await stat(path)).size > 128 * 1024) throw Error('oversize');
    const report = await evaluateOntarioEvidence(JSON.parse(await readFile(path, 'utf8')), dirname(path), candidate!, environmentId!);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.evidenceComplete ? 0 : 1;
  } catch { console.error('Unable to read a valid Ontario evidence manifest. No evidence contents were logged.'); process.exitCode = 2; }
}
