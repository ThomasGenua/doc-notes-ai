import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { captureLanguages, languageReviewPack } from '../src/ai/evals/language-capture.js';

const value = (flag: string) => { const at = process.argv.indexOf(flag); return at < 0 ? undefined : process.argv[at + 1]; };
try {
  if (!process.argv.includes('--allow-paid') || !value('--out')) throw new Error('Use --allow-paid --max-calls 13 --out NEW_DIRECTORY only after gateway and spending approval');
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) throw new Error('Capture requires a clean, committed source tree');
  const directory = resolve(value('--out')!);
  await mkdir(directory); // exclusive new directory, never overwrite an earlier review
  await captureLanguages({ endpoint: process.env.LANGUAGE_EVAL_GATEWAY_URL ?? '', apiKey: process.env.LANGUAGE_EVAL_GATEWAY_KEY ?? '',
    revision, allowPaid: true, maxCalls: Number(value('--max-calls')),
    checkpoint: async evidence => {
      // Append-only snapshots preserve completed cases if a later call fails.
      const prefix = `${directory}/${String(Object.keys(evidence.outputs).length).padStart(2, '0')}`;
      await writeFile(prefix + '-evidence.json', JSON.stringify(evidence, null, 2), { flag: 'wx' });
      await writeFile(prefix + '-review.html', languageReviewPack(evidence), { flag: 'wx' });
    } });
  console.log('Captured 13 synthetic cases. No reviews or release approvals were created.');
} catch {
  // Do not log gateway errors: providers can echo credentials or request data.
  console.error('Capture stopped. Verify approval, clean git state, dedicated gateway variables and a new output directory. Completed snapshots remain available; calls were not retried.');
  process.exitCode = 2;
}
