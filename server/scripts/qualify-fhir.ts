import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { fhirConnection, fhirId, FhirTransport } from '../src/interop/fhir-r4.js';
const fixture = z
  .object({
    practiceId: z.uuid(),
    country: z.string().length(2),
    runId: z.uuid(),
    patientRef: fhirId,
    encounterRef: fhirId,
    first: z.string().min(1),
    last: z.string().min(1),
    dob: z.iso.date(),
    day: z.iso.date(),
    timeZone: z.string().min(1),
    external: z.string().nullable(),
    signedAt: z.iso.datetime(),
  })
  .strict();

async function main() {
  const path = process.argv[2];
  if (!path) throw Error('Supply a synthetic sandbox fixture manifest.');
  const b = fixture.parse(JSON.parse(await readFile(path, 'utf8')));
  const c = await fhirConnection(b.practiceId, b.country, 'sandbox');
  if (!c) throw Error('No matching sandbox connection is configured.');
  const service = new FhirTransport(c, process.env[c.tokenEnv]!);
  await service.match(b.patientRef, b.encounterRef, b);
  const text = 'Synthetic GPTDoc connector qualification. No patient information. Run ' + b.runId;
  const first = await service.file(b.runId, b.patientRef, b.encounterRef, text, b.signedAt, null);
  const replay = await service.file(b.runId, b.patientRef, b.encounterRef, text, b.signedAt, null);
  if (first !== replay) throw Error('The sandbox returned different receipt IDs.');
  console.log(
    JSON.stringify({
      runId: b.runId,
      approvalReference: c.approvalReference,
      documentId: first,
      verified: true,
      replayVerified: true,
    }),
  );
}
main().catch(() => {
  console.error(
    'Qualification was not confirmed. Check the synthetic record, sandbox capability statement, credentials and write/read-back access. Retry with the same run ID.',
  );
  process.exitCode = 1;
});
