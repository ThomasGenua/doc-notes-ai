import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { qualifyRecordings, recordingEvidenceHash, recordingQualificationSchema } from '../src/ai/evals/recording-qualification.js';

// stdout is a content-free report (or blank template), never captured text.
// No credentials, database connection, network request or paid provider.
const args = process.argv.slice(2);
const flag = (key: string) => args[args.indexOf(key) + 1];
const build = flag('--build');
if (!args.includes('--build') || !/^[a-f0-9]{40}$/.test(build ?? '')) {
  console.error('Use --build <full candidate SHA> with --manifest <synthetic JSON>, --hashes, or --template.'); process.exit(2);
}
if (args.includes('--template')) {
  console.log(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic', build, recordings: [], devices: [] }, null, 2));
  process.exit(0);
}
try {
  if (!args.includes('--manifest')) throw new Error('manifest required');
  const path = realpathSync(resolve(flag('--manifest')!)), directory = dirname(path);
  if (!lstatSync(path).isFile() || lstatSync(path).size > 8 * 1024 * 1024) throw new Error('manifest too large');
  const data = recordingQualificationSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const hashes = new Map<string, string>();
  for (const item of data.recordings) {
    // Resolve against the manifest directory, reject escape paths and links,
    // and bound bytes before reading. Missing files leave the gate failed.
    try {
      const candidate = resolve(directory, item.audioPath), rel = relative(directory, candidate);
      if (isAbsolute(item.audioPath) || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue;
      const actual = realpathSync(candidate), actualRel = relative(directory, actual);
      if (actual !== candidate || actualRel === '..' || actualRel.startsWith(`..${sep}`) || isAbsolute(actualRel)) continue;
      const stat = lstatSync(actual);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 44 || stat.size > 180 * 1024 * 1024) continue;
      const hash = createHash('sha256'), stream = createReadStream(actual);
      let bytes = 0;
      for await (const chunk of stream) {
        bytes += chunk.length;
        if (bytes > 180 * 1024 * 1024) { stream.destroy(); throw new Error('recording limit'); }
        hash.update(chunk);
      }
      if (bytes === stat.size) hashes.set(item.id, hash.digest('hex'));
    } catch { /* No raw filenames, captured text or filesystem errors in the report. */ }
  }
  if (args.includes('--hashes')) {
    console.log(JSON.stringify(data.recordings.map(item => ({ id: item.id, recordingMatches: hashes.get(item.id) === item.audioHash,
      evidenceHash: recordingEvidenceHash(data.build, item) })), null, 2));
  } else {
    const result = qualifyRecordings(data, build!, hashes);
    console.log(JSON.stringify(result, null, 2));
    if (!result.readyForSupervisedPilot) process.exitCode = 1;
  }
} catch {
  console.error('Qualification input could not be validated. Use the documented synthetic schema; no raw input was logged.'); process.exitCode = 2;
}
