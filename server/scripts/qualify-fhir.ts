import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { getLivePatient, getLiveProvider, getLiveSchedule } from '../src/oscar/adapter.js';
import { normalizeOscarBaseUrl } from '../src/oscar/url.js';
import { canadianBridge,checkSandboxProfile,fhirConnection, fhirId, FhirTransport } from '../src/interop/fhir-r4.js';
const fixture = z
  .object({
    practiceId: z.uuid(),
    country: z.string().length(2),
    runId: z.uuid(),
    bridge:canadianBridge.optional(),
    clinicianId: z.uuid().optional(),
    appointmentRef: fhirId.optional(),
    oscar: z
      .object({ appointment: z.string().min(1), provider: z.string().min(1) })
      .strict()
      .optional(),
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
  checkSandboxProfile(c,b.bridge);
  const service = new FhirTransport(c, process.env[c.tokenEnv]!);
  await service.match(b.patientRef, b.encounterRef, b);
  if (c.profile) {
    const practitioner = b.clinicianId && c.schedulePractitioners?.[b.clinicianId];
    if (!practitioner || !b.external || !b.appointmentRef)
      throw Error('Supply the mapped clinician and synthetic appointment.');
    const local = { ...b, external: b.external };
    const booked = await service.schedule(b.patientRef, practitioner, local);
    const appointment = booked.items.find((a) => a.id === b.appointmentRef);
    if (
      !appointment ||
      !Number.isInteger(appointment.minutes) ||
      appointment.minutes <= 0 ||
      new Date(appointment.start).toLocaleDateString('en-CA', { timeZone: b.timeZone }) !== b.day
    )
      throw Error('Synthetic appointment mismatch.');
    const chart = await service.chart(b.patientRef, local);
    if (!chart.items.length) throw Error('Provide a synthetic chart containing a coded entry.');
    if (c.profile.product === 'oscar-bridge-r4') {
      const env = (name: string) =>
        z
          .string()
          .min(1)
          .parse(process.env['OSCAR_SANDBOX_' + name]);
      const credentials = {
        baseUrl: normalizeOscarBaseUrl(env('URL')),
        consumerKey: env('CONSUMER_KEY'),
        consumerSecret: env('CONSUMER_SECRET'),
        accessToken: env('TOKEN'),
        accessTokenSecret: env('TOKEN_SECRET'),
      };
      if (!b.oscar || (await getLiveProvider(credentials)).reference !== b.oscar.provider)
        throw Error('Provider mismatch.');
      const person = await getLivePatient(credentials, b.external);
      const schedule = await getLiveSchedule(credentials, b.day, b.timeZone);
      if (
        person.demographicReference !== b.external ||
        person.birthDate !== b.dob ||
        !schedule.some((r) => r.reference === b.oscar!.appointment && r.demographicReference === b.external)
      )
        throw Error('Check the OSCAR synthetic chart and booking.');
    }
  }
  const text = 'Synthetic GPTDoc connector qualification. No patient information. Run ' + b.runId;
  const first = await service.file(b.runId, b.patientRef, b.encounterRef, text, b.signedAt, null);
  const replay = await service.file(b.runId, b.patientRef, b.encounterRef, text, b.signedAt, null);
  if (first !== replay) throw Error('The sandbox returned different receipt IDs.');
  console.log(
    JSON.stringify({
      runId: b.runId,
      approvalReference: c.approvalReference,
      product: c.profile?.product,
      bridge:b.bridge,
      appointmentAndChartVerified: !!c.profile,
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
