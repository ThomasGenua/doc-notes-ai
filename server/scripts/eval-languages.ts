import { readFileSync } from 'node:fs';
import { LANGUAGE_CASES } from '../src/ai/evals/language-cases.js';
import { languageQualityReport, LANGUAGE_FIXTURE_HASH, type LanguageEvidence } from '../src/ai/evals/language-score.js';

// Offline by design: accepts captured responses from synthetic evals and
// qualified reviews. Never silently makes paid AI calls or approves fixtures.
if (process.argv.includes('--fixtures')) {
  console.log(JSON.stringify({ fixtureHash: LANGUAGE_FIXTURE_HASH, cases: LANGUAGE_CASES }, null, 2));
} else {
  const at = process.argv.indexOf('--evidence');
  let evidence: LanguageEvidence | undefined;
  try {
    if (at >= 0 && process.argv[at + 1]) evidence = JSON.parse(readFileSync(process.argv[at + 1]!, 'utf8')) as LanguageEvidence;
    const report = languageQualityReport(evidence);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.releaseReady ? 0 : 2;
  } catch { console.error('Invalid language evidence. No language is approved.'); process.exitCode = 2; }
}
