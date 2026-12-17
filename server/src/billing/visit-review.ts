import { z } from 'zod';
import type { Actor, Executor } from '../db.js';
import { regionalPractice } from '../account/workspace-region.js';
import { channels, type Channel } from './partners.js';
import { digest, WorkflowError } from '../clinical/connected/shared.js';
import { healthNumberValid, validateClaim } from './ohip.js';

export type Agreement = Channel['clinics'][number] & { partner: string; name: string };
export async function practiceBilling(tx: Executor, actor: Actor) {
  const clinic = await regionalPractice(tx, actor);
  if (
    !clinic ||
    !['owner', 'admin', 'provider'].includes(clinic.role) ||
    clinic.country !== 'CA' ||
    !['on', 'ontario', 'ca-on'].includes(clinic.subdivision?.trim().toLowerCase() ?? '')
  )
    return null;
  const rows = await channels();
  const contracts = rows.flatMap((p) =>
    p.clinics.filter((c) => c.practiceId === clinic.id).map((c) => ({ ...c, partner: p.code, name: p.name })),
  );
  return { clinic, contract: contracts[0] };
}

export function deadline(day: string, rule: { unit: 'days' | 'months'; value: number }) {
  const date = new Date(day + 'T00:00:00Z');
  if (rule.unit === 'days') date.setUTCDate(date.getUTCDate() + rule.value);
  else {
    const d = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() + rule.value + 1, 0);
    date.setUTCDate(Math.min(d, date.getUTCDate()));
  }
  return date.toISOString().slice(0, 10);
}

export function rulesFor(day: string, contract: Agreement | undefined) {
  const matches = contract?.rules.filter((r) => r.from <= day && day <= r.through) ?? [];
  if (matches.length > 1)
    throw new WorkflowError(409, 'Conflicting clinic billing rules. Review the effective dates.');
  return matches[0];
}

const serviceFields = z
  .object({
    code: z.string().trim().toUpperCase().max(5),
    diagnosis: z.string().trim().toUpperCase().max(4),
    amount: z.int().nonnegative().max(999999),
    units: z.int().min(1).max(99),
  })
  .strict();
export type PartnerService = z.infer<typeof serviceFields>;
export const reviewFields = serviceFields
  .extend({
    model: z.enum(['fee', 'FHO', 'FHN', 'shadow', 'incentive']),
    referring: z.string().trim().max(6),
    additional: z.array(serviceFields).min(1).max(19).optional(),
    description: z.string().trim().max(180),
  })
  .strict();

type Subject = { id: string; kind: 'eligibility' | 'claim' | 'invoice' | 'excluded' };
export async function billingSource(tx: Executor, actor: Actor, input: Subject) {
  const access = await practiceBilling(tx, actor);
  if (!access) throw new WorkflowError(403, 'Ontario practice membership required.');
  const { clinic, contract } = access;
  const eligibility = input.kind === 'eligibility';
  const record = (
    await tx.query(
      eligibility
        ? `SELECT a.patient_id,a.id AS appointment_id,a.scheduled_at AS service,a.updated_at,a.status,NULL AS note_id,NULL AS notes
 FROM public.appointments a WHERE a.id=$1 AND a.physician_id=$2 AND a.status IN ('scheduled','confirmed','checked-in','in-room','with-provider') FOR SHARE`
        : `SELECT n.patient_id,n.id AS note_id,n.appointment_id,coalesce(a.scheduled_at,n.created_at) AS service,n.signed_at,n.notes,
 (SELECT string_agg(x.body,E'\n' ORDER BY x.created_at,x.id) FROM public.note_addenda x WHERE x.note_id=n.id AND x.physician_id=n.physician_id) AS additions
 FROM public.patient_notes n LEFT JOIN public.appointments a ON a.id=n.appointment_id AND a.physician_id=n.physician_id AND a.patient_id=n.patient_id
 WHERE n.id=$1 AND n.physician_id=$2 AND n.signed_at IS NOT NULL FOR SHARE OF n`,
      [input.id, actor.userId],
    )
  ).rows[0];
  if (!record) throw new WorkflowError(409, 'Open a current appointment or signed visit.');
  const p = (
    await tx.query(
      `SELECT id,first_name,last_name,date_of_birth,health_card_number,health_card_province FROM public.patients
 WHERE physician_id=$1 AND id=$2 AND archived_at IS NULL FOR SHARE`,
      [actor.userId, record.patient_id],
    )
  ).rows[0];
  if (!p) throw new WorkflowError(409, 'An active chart is required.');
  const restricted = !!(
    await tx.query(
      `SELECT 1 FROM public.consent_directives WHERE patient_id=$1 AND physician_id=$2 AND effective_on<=public.clinic_today()
  AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today()) LIMIT 1`,
      [p.id, actor.userId],
    )
  ).rowCount;
  const day = new Date(record.service).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' });
  const card =
    p.health_card_province === 'ON'
      ? /^(\d{10})([A-Z]{0,2})$/.exec(String(p.health_card_number).toUpperCase().replace(/[\s-]/g, ''))
      : null;
  const patient = {
    dob: p.date_of_birth as string | null,
    healthNumber: card?.[1] ?? '',
    versionCode: card?.[2] ?? '',
  };
  const localClaims = eligibility
    ? []
    : (
        await tx.query(
          `SELECT id,status,disposition,items FROM public.ohip_claims WHERE physician_id=$1 AND note_id=$2 ORDER BY created_at DESC`,
          [actor.userId, input.id],
        )
      ).rows;
  const previous = eligibility
    ? null
    : (
        await tx.query(
          `SELECT id,stage,reference,reason,updated_at,packet FROM private.visit_accounts
 WHERE physician_id=$1 AND note_id=$2 ORDER BY created_at DESC LIMIT 1`,
          [actor.userId, input.id],
        )
      ).rows[0];
  const rules = rulesFor(day, contract);
  const hash = digest({
    record,
    p,
    clinic: clinic.id,
    contract,
    restricted,
    localClaims,
    prior: previous?.id,
  });
  return {
    record,
    p,
    clinic,
    contract,
    rules,
    day,
    patient,
    hash,
    recordHash: digest({ p, record }),
    restricted,
    localClaims,
    previous,
  };
}
export function inspect(
  source: Awaited<ReturnType<typeof billingSource>>,
  kind: Subject['kind'],
  fields: z.infer<typeof reviewFields>,
) {
  const { patient, clinic, p, record, day, rules, contract, hash, restricted, localClaims, previous } =
    source;
  const issues: string[] = [];
  const external = kind === 'eligibility' || kind === 'claim';
  if (external && (!contract || restricted))
    issues.push(
      restricted
        ? 'Review the chart consent directive before sharing.'
        : 'No approved billing connection for this practice.',
    );
  if (kind !== 'eligibility' && localClaims.length)
    issues.push('This visit already has a local OHIP claim. Review the existing claim first.');
  if (previous && previous.stage !== 'rejected')
    issues.push('A billing decision already exists. Open it to check progress.');
  const multi = kind === 'claim' && contract?.claimProtocol === 'services-v2' && fields.model === 'fee';
  if (fields.additional && !multi)
    issues.push('Additional services require a configured fee-for-service connection.');
  const { code, diagnosis, amount, units } = fields;
  const services = [{ code, diagnosis, amount, units }, ...(fields.additional ?? [])];
  const total = services.reduce((sum, service) => sum + service.amount, 0);
  const checklist: string[] = [];
  if (kind === 'claim') {
    if (new Set(services.map((service) => service.code)).size !== services.length)
      issues.push('Duplicate fee code. Review the units for this service.');
    if (multi && (total > 999999 || services.some((service) => !service.amount)))
      issues.push('Check service amounts and total in cents.');
    for (const service of services) {
      const rule = rules?.codes.find((c) => c.code === service.code);
      if (!rule) issues.push('A current clinic checklist is required for this code.');
      else checklist.push(...rule.requirements.map((text) => (multi ? service.code + ' · ' + text : text)));
    }
    if (checklist.length > 20) issues.push('This request exceeds the limit of 20 supporting passages.');
    issues.push(
      ...validateClaim({
        healthNumber: patient.healthNumber,
        versionCode: patient.versionCode,
        patientDob: patient.dob ?? '',
        paymentProgram: 'HCP',
        payee: 'P',
        referringProviderNumber: fields.referring,
        items: services.map((service) => ({
          feeCode: service.code,
          services: service.units,
          diagnosticCode: service.diagnosis,
          feeCents: service.amount,
          serviceDate: day,
        })),
      }),
    );
  }
  if (kind === 'eligibility' && (!patient.dob || !healthNumberValid(patient.healthNumber)))
    issues.push('Check Ontario card and birth date.');
  if ((kind === 'excluded' || kind === 'invoice') && !fields.description)
    issues.push('Describe the service or reason.');
  if (kind === 'invoice' && fields.amount <= 0) issues.push('Enter a positive amount in cents.');
  const packet = {
    kind,
    day,
    clinic: clinic.name,
    ...(external ? { account: contract?.account, partner: contract?.partner, patient } : {}),
    ...(kind === 'claim'
      ? {
          ...(multi
            ? { protocol: 'services-v2', services, amount: total }
            : { code, diagnosis, amount, units }),
          model: fields.model,
          referring: fields.referring,
          ...(previous ? { corrects: previous.id, priorReference: previous.reference } : {}),
        }
      : {}),
    ...(kind === 'invoice' ? { description: fields.description, amount: fields.amount } : {}),
    ...(kind === 'excluded' ? { description: fields.description } : {}),
  };
  return {
    hash: digest({ hash, packet }),
    patient: p.first_name + ' ' + p.last_name,
    dob: p.date_of_birth,
    day,
    packet,
    issues,
    checklist,
    note: kind === 'claim' ? [record.notes, record.additions].filter(Boolean).join('\n\n') : null,
    ruleSource: rules?.source,
    partner: contract?.name,
    prior: previous?.reason ?? null,
  };
}
