import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { WorkflowError } from '../clinical/connected/shared.js';

const localId = z.string().regex(/^[A-Za-z0-9.-]{1,64}$/);
export const fhirId = localId;
export const canadianBridge = z
  .object({
    product: z.enum(['ps-suite-bridge-r4', 'accuro-bridge-r4', 'med-access-bridge-r4']),
    vendorVersion: z.string().trim().min(1).max(80),
    hosting: z.enum(['hosted', 'on-premises']),
  })
  .strict();
export function checkSandboxProfile(c: FhirConnection, expected: unknown) {
  if (!c.profile || !('vendorVersion' in c.profile)) {
    if (expected !== undefined) throw new WorkflowError(409, 'Sandbox profile mismatch.');
    return;
  }
  const value = canadianBridge.safeParse(expected);
  if (
    c.country !== 'CA' ||
    c.mode !== 'sandbox' ||
    !value.success ||
    value.data.product !== c.profile.product ||
    value.data.hosting !== c.profile.hosting ||
    value.data.vendorVersion !== c.profile.vendorVersion
  ) {
    throw new WorkflowError(409, 'Check the Canadian sandbox product, version and hosting.');
  }
}
const connection = z
  .object({
    mode: z.enum(['sandbox', 'clinical']),
    practiceId: z.uuid(),
    country: z.string().regex(/^[A-Z]{2}$/),
    name: z.string().trim().min(1).max(100),
    baseUrl: z
      .url()
      .max(1000)
      .refine((v) => {
        const u = new URL(v);
        return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash;
      }),
    tokenEnv: z.string().regex(/^FHIR_TOKEN_[A-Z0-9_]+$/),
    approvalReference: z.string().trim().min(1).max(180),
    identifierSystem: z.url().optional(),
    profile: z
      .discriminatedUnion('product', [
        canadianBridge,
        z.object({ product: z.literal('epic-r4') }).strict(),
        z.object({ product: z.literal('oscar-bridge-r4'), integrationId: z.uuid() }).strict(),
      ])
      .optional(),
    qualificationReference: z.string().trim().min(1).max(160).optional(),
    schedulePractitioners: z.record(z.uuid(), localId).optional(),
  })
  .strict();
export type FhirConnection = z.infer<typeof connection>;
export async function fhirConnection(
  practiceId: string,
  country: string,
  mode: 'sandbox' | 'clinical' = 'clinical',
) {
  const file = process.env.FHIR_CONNECTIONS_FILE;
  if (!file) return null;
  try {
    const rows = z
      .array(connection)
      .max(500)
      .parse(JSON.parse(await readFile(file, 'utf8')));
    const match = rows.filter((c) => c.practiceId === practiceId && c.country === country && c.mode === mode);
    if (match.length !== 1 || !process.env[match[0]!.tokenEnv]) return null;
    const chosen = match[0]!;
    if(chosen.profile&&'vendorVersion' in chosen.profile&&(mode!=='sandbox'||country!=='CA'))return null;
    if (
      chosen.profile &&
      (!chosen.identifierSystem ||
        !chosen.schedulePractitioners ||
        (mode === 'clinical' && !chosen.qualificationReference))
    )
      return null;
    return chosen;
  } catch {
    throw new WorkflowError(503, 'The clinic FHIR connection could not be loaded.');
  }
}
export const filingNamespace = 'urn:gptdoc:fhir:document';
const ref = z.object({ reference: z.string() });
const person = z.object({
  resourceType: z.literal('Patient'),
  id: localId,
  active: z.boolean().optional(),
  birthDate: z.string(),
  name: z.array(
    z.object({
      family: z.string().optional(),
      given: z.array(z.string()).optional(),
      use: z.string().optional(),
    }),
  ),
  identifier: z.array(z.object({ system: z.string().optional(), value: z.string().optional() })).optional(),
});
const visit = z.object({
  resourceType: z.literal('Encounter'),
  id: localId,
  status: z.string(),
  subject: ref,
  period: z.object({ start: z.string(), end: z.string().optional() }),
});
const statement = z.object({
  resourceType: z.literal('CapabilityStatement'),
  fhirVersion: z.string(),
  rest: z.array(
    z.object({
      mode: z.string(),
      resource: z
        .array(
          z.object({
            type: z.string(),
            conditionalCreate: z.boolean().optional(),
            interaction: z.array(z.object({ code: z.string() })).optional(),
          }),
        )
        .optional(),
    }),
  ),
});
const document = z.object({
  resourceType: z.literal('DocumentReference'),
  id: localId,
  status: z.literal('current'),
  subject: ref,
  identifier: z.array(z.object({ system: z.string().optional(), value: z.string().optional() })),
  context: z.object({ encounter: z.array(ref) }),
  content: z.array(z.object({ attachment: z.object({ contentType: z.string(), data: z.string() }) })),
});
const bundle = z.object({
  resourceType: z.literal('Bundle'),
  type: z.literal('searchset'),
  total: z.number().optional(),
  link: z.array(z.object({ relation: z.string() })).optional(),
  entry: z.array(z.object({ resource: z.unknown() })).optional(),
});

export type FhirFetch = (url: string, req: RequestInit) => Promise<Response>;
export class FhirTransport {
  constructor(
    private config: FhirConnection,
    private token: string,
    private send: FhirFetch = fetch,
  ) {
    if (config.profile && 'vendorVersion' in config.profile) checkSandboxProfile(config, config.profile);
  }
  private refersTo(reference: string, target: string) {
    return reference === target || reference === this.config.baseUrl.replace(/\/$/, '') + '/' + target;
  }
  private async call(path: string, options: RequestInit = {}) {
    try {
      const result = await this.send(this.config.baseUrl.replace(/\/$/, '') + '/' + path, {
        ...options,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: 'Bearer ' + this.token,
          Accept: 'application/fhir+json',
          ...options.headers,
        },
      });
      if (!result.ok) throw Error();
      if (options.method === 'POST') {
        await result.body?.cancel();
        return null;
      }
      const reader = result.body?.getReader();
      if (!reader) throw Error();
      const chunks: Uint8Array[] = [];
      let length = 0;
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.length;
        if (length > 3 * 1024 * 1024) {
          await reader.cancel();
          throw Error();
        }
        chunks.push(part.value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch {
      throw new WorkflowError(
        502,
        'The EMR response could not be confirmed. Retry with the same chart and encounter.',
      );
    }
  }
  async matchedPatient(
    patientRef: string,
    local: { first: string; last: string; dob: string; external: string },
  ) {
    const patientPath = 'Patient/' + localId.parse(patientRef);
    const p = person.parse(await this.call(patientPath));
    const norm = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
    if (
      !this.config.identifierSystem ||
      p.id !== patientRef ||
      p.active === false ||
      p.birthDate !== local.dob ||
      !p.name.some(
        (n) =>
          n.use !== 'old' &&
          norm(n.family ?? '') === norm(local.last) &&
          norm(n.given?.join(' ') ?? '') === norm(local.first),
      ) ||
      !p.identifier?.some((i) => i.system === this.config.identifierSystem && i.value === local.external)
    )
      throw new WorkflowError(409, 'Check the EMR chart identity, including its external identifier.');
    return patientPath;
  }
  async chart(patientRef: string, local: { first: string; last: string; dob: string; external: string }) {
    if (!this.config.profile) throw new WorkflowError(409, 'Qualify chart retrieval for this clinic first.');
    const patientPath = await this.matchedPatient(patientRef, local);
    const coding = z.object({ code: z.string().optional(), display: z.string().optional() });
    const concept = z.object({ text: z.string().optional(), coding: z.array(coding).optional() });
    const labels = (c: z.infer<typeof concept> | undefined) =>
      c?.text?.trim() || c?.coding?.[0]?.display || c?.coding?.[0]?.code;
    const entry = z.object({
      resourceType: z.enum(['Condition', 'AllergyIntolerance', 'MedicationRequest']),
      id: localId,
      patient: ref.optional(),
      subject: ref.optional(),
      code: concept.optional(),
      medicationCodeableConcept: concept.optional(),
      medicationReference: z.object({ display: z.string().optional() }).optional(),
      status: z.string().optional(),
      clinicalStatus: concept.optional(),
      verificationStatus: concept.optional(),
      recordedDate: z.string().optional(),
      authoredOn: z.string().optional(),
    });
    const parts = await Promise.all(
      (['Condition', 'AllergyIntolerance', 'MedicationRequest'] as const).map(async (kind) => {
        const params = new URLSearchParams({ patient: patientPath, _count: '25' });
        const data = bundle.safeParse(await this.call(kind + '?' + params.toString()));
        if (!data.success) throw new WorkflowError(409, 'Check the chart search response in the EMR.');
        const rows = (data.data.entry ?? []).slice(0, 25).flatMap(({ resource }) => {
          const parsed = entry.safeParse(resource);
          if (!parsed.success) throw new WorkflowError(409, 'Review the chart resource in the EMR.');
          const r = parsed.data;
          const owner = kind === 'AllergyIntolerance' ? r.patient : r.subject;
          if (
            r.resourceType !== kind ||
            !owner ||
            !this.refersTo(owner.reference, patientPath) ||
            [r.patient, r.subject].some((ref) => ref && !this.refersTo(ref.reference, patientPath))
          )
            throw new WorkflowError(409, 'The EMR returned a record for an unexpected chart.');
          if (
            r.status === 'entered-in-error' ||
            r.verificationStatus?.coding?.some((x) => x.code === 'entered-in-error')
          )
            return [];
          const label =
            kind === 'MedicationRequest'
              ? (labels(r.medicationCodeableConcept) ?? r.medicationReference?.display)
              : labels(r.code);
          return [
            {
              kind,
              id: r.id,
              label: label ?? null,
              status: r.status ?? labels(r.clinicalStatus) ?? null,
              verification: labels(r.verificationStatus) ?? null,
              date: r.recordedDate ?? r.authoredOn ?? null,
            },
          ];
        });
        return {
          rows,
          more:
            (data.data.entry?.length ?? 0) > 25 ||
            (data.data.total ?? 0) > 25 ||
            !!data.data.link?.some((l) => l.relation === 'next'),
        };
      }),
    );
    return { items: parts.flatMap((p) => p.rows), more: parts.some((p) => p.more) };
  }
  async schedule(
    patientRef: string,
    practitioner: string,
    local: { first: string; last: string; dob: string; external: string },
  ) {
    const patientPath = await this.matchedPatient(patientRef, local);
    const staffPath = 'Practitioner/' + localId.parse(practitioner);
    const params = new URLSearchParams({
      patient: patientPath,
      practitioner: staffPath,
      status: 'booked',
      _count: '50',
    });
    const data = bundle.parse(await this.call('Appointment?' + params.toString()));
    const booked = z.object({
      resourceType: z.literal('Appointment'),
      id: localId,
      status: z.literal('booked'),
      start: z.iso.datetime({ offset: true }),
      end: z.iso.datetime({ offset: true }),
      participant: z.array(z.object({ actor: ref.optional() })),
    });
    const items = (data.entry ?? []).slice(0, 50).map(({ resource }) => {
      const visit = booked.parse(resource);
      const refs = visit.participant.map((p) => p.actor?.reference ?? '');
      if (
        !refs.some((r) => this.refersTo(r, patientPath)) ||
        !refs.some((r) => this.refersTo(r, staffPath)) ||
        refs.some((r) => /(^|\/)Patient\//.test(r) && !this.refersTo(r, patientPath))
      )
        throw new WorkflowError(409, 'Check the appointment participants in the EMR.');
      const minutes = (Date.parse(visit.end) - Date.parse(visit.start)) / 60000;
      return { id: visit.id, start: visit.start, minutes };
    });
    return { items, more: (data.entry?.length ?? 0) > 50 || !!data.link?.some((l) => l.relation === 'next') };
  }
  async match(
    patientRef: string,
    encounterRef: string,
    local: {
      first: string;
      last: string;
      dob: string;
      external: string | null;
      day: string;
      timeZone: string;
    },
  ) {
    const [cap, p, e] = await Promise.all([
      this.call('metadata'),
      this.call('Patient/' + localId.parse(patientRef)),
      this.call('Encounter/' + localId.parse(encounterRef)),
    ]);
    const caps = statement.safeParse(cap),
      patient = person.safeParse(p),
      encounter = visit.safeParse(e);
    if (
      !caps.success ||
      !caps.data.fhirVersion.startsWith('4.0.') ||
      (this.config.profile &&
        !caps.data.rest.some(
          (r) =>
            r.mode === 'server' &&
            [
              'Patient',
              'Encounter',
              'Appointment',
              'Condition',
              'AllergyIntolerance',
              'MedicationRequest',
            ].every((type) =>
              r.resource?.some(
                (v) =>
                  v.type === type &&
                  v.interaction?.some(
                    (x) => x.code === (['Patient', 'Encounter'].includes(type) ? 'read' : 'search-type'),
                  ),
              ),
            ),
        )) ||
      !caps.data.rest.some(
        (r) =>
          r.mode === 'server' &&
          r.resource?.some(
            (v) =>
              v.type === 'DocumentReference' &&
              v.conditionalCreate &&
              ['create', 'search-type'].every((i) => v.interaction?.some((x) => x.code === i)),
          ),
      )
    )
      throw new WorkflowError(
        409,
        'The EMR must support R4 DocumentReference conditional create and identifier search.',
      );
    const norm = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
    if (
      !patient.success ||
      patient.data.id !== patientRef ||
      patient.data.active === false ||
      patient.data.birthDate !== local.dob ||
      !patient.data.name.some(
        (n) =>
          n.use !== 'old' &&
          norm(n.family ?? '') === norm(local.last) &&
          [n.given?.[0] ?? '', n.given?.join(' ') ?? ''].some((s) => norm(s) === norm(local.first)),
      ) ||
      (this.config.identifierSystem &&
        (!local.external ||
          !patient.data.identifier?.some(
            (i) => i.system === this.config.identifierSystem && i.value === local.external,
          )))
    )
      throw new WorkflowError(409, 'The remote and local patient identifiers do not match.');
    const day = (value: string) =>
      /^\d{4}-\d\d-\d\d$/.test(value)
        ? value
        : Number.isFinite(Date.parse(value))
          ? new Intl.DateTimeFormat('en-CA', {
              timeZone: local.timeZone,
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
            }).format(new Date(value))
          : '';
    if (
      !encounter.success ||
      encounter.data.id !== encounterRef ||
      !this.refersTo(encounter.data.subject.reference, 'Patient/' + patientRef) ||
      !['arrived', 'triaged', 'in-progress', 'onleave', 'finished'].includes(encounter.data.status) ||
      day(encounter.data.period.start) !== local.day
    )
      throw new WorkflowError(409, 'The remote encounter must match this patient and visit date.');
  }
  async find(key: string, patientRef: string, encounterRef: string, payloadHash: string) {
    const result = bundle.safeParse(
      await this.call(
        'DocumentReference?' + new URLSearchParams({ identifier: filingNamespace + '|' + key, _count: '2' }),
      ),
    );
    if (!result.success) throw new WorkflowError(502, 'The EMR returned an unreadable search result.');
    const entries = result.data.entry ?? [];
    if (
      result.data.link?.some((l) => l.relation === 'next') ||
      (result.data.total ?? entries.length) !== entries.length ||
      entries.length > 1
    )
      throw new WorkflowError(
        409,
        'The EMR identifier is ambiguous. Reconcile the destination before filing.',
      );
    if (!entries.length) return null;
    const d = document.safeParse(entries[0]!.resource);
    if (
      !d.success ||
      !this.refersTo(d.data.subject.reference, 'Patient/' + patientRef) ||
      !d.data.identifier.some((i) => i.system === filingNamespace && i.value === key) ||
      d.data.context.encounter.length !== 1 ||
      !d.data.context.encounter.some((e) => this.refersTo(e.reference, 'Encounter/' + encounterRef)) ||
      d.data.content.length !== 1 ||
      !d.data.content.some(
        (c) =>
          c.attachment.contentType === 'text/plain' &&
          createHash('sha256').update(Buffer.from(c.attachment.data, 'base64')).digest('hex') === payloadHash,
      )
    )
      throw new WorkflowError(
        409,
        'The EMR document does not match this signed copy. Review the destination.',
      );
    return d.data.id;
  }
  async file(
    key: string,
    patientRef: string,
    encounterRef: string,
    text: string,
    signedAt: string,
    replaces: string | null,
  ) {
    const data = Buffer.from(text).toString('base64');
    const payloadHash = createHash('sha256').update(text).digest('hex');
    const existing = await this.find(key, patientRef, encounterRef, payloadHash);
    if (existing) return existing;
    const body = {
      resourceType: 'DocumentReference',
      status: 'current',
      docStatus: 'final',
      date: signedAt,
      type: { coding: [{ system: 'http://loinc.org', code: '11506-3', display: 'Progress note' }] },
      identifier: [{ system: filingNamespace, value: key }],
      subject: { reference: 'Patient/' + patientRef },
      context: { encounter: [{ reference: 'Encounter/' + encounterRef }] },
      content: [{ attachment: { contentType: 'text/plain', data } }],
      ...(replaces && {
        relatesTo: [{ code: 'replaces', target: { reference: 'DocumentReference/' + replaces } }],
      }),
    };
    await this.call('DocumentReference', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/fhir+json',
        'If-None-Exist': 'identifier=' + encodeURIComponent(filingNamespace + '|' + key),
      },
      body: JSON.stringify(body),
    });
    const confirmed = await this.find(key, patientRef, encounterRef, payloadHash);
    if (!confirmed)
      throw new WorkflowError(409, 'The filing is awaiting read-back. Retry to reconcile the same document.');
    return confirmed;
  }
}
