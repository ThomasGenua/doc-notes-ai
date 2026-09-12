import { readFileSync } from 'node:fs';
import { languageReleaseReport, type CapturedLanguageEvidence } from '../src/ai/evals/language-capture.js';
const value = (flag: string) => { const at = process.argv.indexOf(flag); return at < 0 ? undefined : process.argv[at + 1]; };
try {
  const evidence = JSON.parse(readFileSync(value('--evidence') ?? '', 'utf8')) as CapturedLanguageEvidence;
  const report = languageReleaseReport(evidence, value('--revision') ?? '');
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.releaseReady ? 0 : 2;
} catch { console.error('Missing or invalid evidence. Language release check failed closed.'); process.exitCode = 2; }
