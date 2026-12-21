/** Offline only: no model, database or production server calls. */
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { EVAL_CASES } from '../src/ai/evals/cases.js';
import { AI_FUNCTIONS } from '../src/ai/registry.js';
import { manifestFor } from '../src/ai/evals/note-quality.js';
import { clinicReviewPacket, renderClinicReviewPacket } from '../src/release/clinic-review-packet.js';
import { workflowWorksheet } from '../src/release/workflow-exercises.js';
import { billingPilot } from '../src/release/billing-pilot.js';
import { pairedPilot } from '../src/release/paired-scribe-pilot.js';

try {
  const { values } = parseArgs({ options: { output: { type: 'string' } } });
  if (!values.output) throw new Error();
  const cwd = fileURLToPath(new URL('../../', import.meta.url));
  const git = (...args: string[]) => execFileSync('git', ['-c', `safe.directory=${cwd.replaceAll('\\', '/').replace(/\/$/, '')}`, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (git('status', '--porcelain', '--untracked-files=normal')) throw new Error();
  const packet = clinicReviewPacket(EVAL_CASES, manifestFor(EVAL_CASES, AI_FUNCTIONS['voice-to-note']!, git('rev-parse', 'HEAD')));
  // A new directory only: never replace a reviewer's completed packet.
  await mkdir(values.output, { mode: 0o700 });
  await writeFile(join(values.output, 'review.json'), JSON.stringify(packet, null, 2), { flag: 'wx', mode: 0o600 });
  await writeFile(join(values.output, 'review.html'), renderClinicReviewPacket(packet), { flag: 'wx', mode: 0o600 });
  const workflow = workflowWorksheet(packet.manifest.revision);
  if (workflow.fixtureHash !== packet.manifest.fixtureHash ||
      !workflow.encounters.every(row => packet.cases.some(c => row.fixture === c.id))) throw new Error();
  await writeFile(join(values.output, 'workflow-review.json'), JSON.stringify(workflow, null, 2), { flag: 'wx', mode: 0o600 });
  const billing = billingPilot(packet.manifest.revision);
  await writeFile(join(values.output, 'billing-pilot.json'), JSON.stringify(billing, null, 2), { flag: 'wx', mode: 0o600 });
  const pilot=pairedPilot(packet.manifest.revision,packet.manifest.fixtureHash);
  if (!pilot.sessions.every(s=>packet.cases.some(c=>c.id===s.fixture))) throw new Error('Unknown pilot fixture');
  await writeFile(join(values.output,'paired-pilot.json'),JSON.stringify(pilot,null,2),{ flag:'wx',mode:0o600 });
  console.log(JSON.stringify({ revision: packet.manifest.revision, caseCount: packet.cases.length, workflowEncounters: workflow.encounters.length, billingExercises: billing.exercises.length, deviceExercises: packet.deviceExercises.length, providerCallsMade: 0, clinicalReleaseReady: false, status: 'PREPARED_NOT_REVIEWED' }, null, 2));
} catch {
  console.error('Packet not completed. Use a clean committed checkout and --output NEW_DIRECTORY with an existing parent. No model calls or clinical approval were recorded.');
  process.exitCode = 2;
}
