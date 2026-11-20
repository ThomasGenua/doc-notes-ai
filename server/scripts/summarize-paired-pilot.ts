import { readFile } from 'node:fs/promises';
import { summarizePairedPilot } from '../src/release/paired-scribe-pilot.js';
try {
  if(process.argv.length!==3)throw new Error();
  const result=summarizePairedPilot(JSON.parse(await readFile(process.argv[2]!,'utf8')));
  console.log(JSON.stringify(result,null,2));
} catch {
  console.error('No summary generated. Use the structured paired-pilot.json from the clinic packet; check the schedule, statuses and required numbers. Do not add names, chart text or free-text fields.');
  process.exitCode=2;
}
