/**
 * A lab requisition written from the chart and the orders the clinician placed.
 *
 * Deterministic and chart-only: the patient lines come from the chart, the
 * tests, priority and reasons from the lab orders as entered, the clinician
 * from their profile. Clinical information is whatever the clinician types on
 * the requisition screen; nothing is taken from a note, a transcript or a
 * model, and a blank stays out of the text. The result is a draft the
 * clinician reads, edits and confirms before it is saved, printed or faxed.
 */
import { labRequisitionRule, requisitionPaymentLabel, type RequisitionPayment } from './provinces';

export type RequisitionLanguage = 'en' | 'fr';
export type LabPriority = 'routine' | 'urgent' | 'stat';

export interface RequisitionOrder {
  id: string;
  patientId: string | null;
  testName: string;
  testCode?: string | null;
  priority?: string | null;
  orderingDiagnosis?: string | null;
  notes?: string | null;
  requisitionNumber?: string | null;
  status?: string | null;
}

export interface RequisitionPatient {
  id: string;
  firstName: string;
  lastName: string;
  /** YYYY-MM-DD. */
  dateOfBirth?: string | null;
  gender?: string | null;
  healthCardNumber?: string | null;
  healthCardProvince?: string | null;
  address?: string | null;
  phone?: string | null;
}

export interface RequisitionClinician {
  fullName: string;
  licenceNumber?: string | null;
  college?: string | null;
}

export interface RequisitionInput {
  language: RequisitionLanguage;
  /** YYYY-MM-DD, the day it is written. */
  date: string;
  requisitionNumber: string;
  country: string | null;
  /** The clinic's province: it decides the form and the payment choice. */
  province: string | null;
  patient: RequisitionPatient;
  clinician: RequisitionClinician;
  orders: readonly RequisitionOrder[];
  payment: RequisitionPayment | null;
  /** Typed by the clinician on the requisition screen. Never pre-filled. */
  clinicalInformation: string;
  copyTo: string;
}

const PRIORITY_RANK: Record<LabPriority, number> = { routine: 0, urgent: 1, stat: 2 };

export function labPriority(value: string | null | undefined): LabPriority {
  return value === 'urgent' || value === 'stat' ? value : 'routine';
}

/** The most urgent priority among the tests: a requisition goes at the pace of its fastest test. */
export function requisitionPriority(orders: readonly RequisitionOrder[]): LabPriority {
  return orders.reduce<LabPriority>((top, o) => {
    const p = labPriority(o.priority);
    return PRIORITY_RANK[p] > PRIORITY_RANK[top] ? p : top;
  }, 'routine');
}

/** Cryptographically secure default so a requisition number cannot be predicted. */
function secureRandom(): number {
  const word = new Uint32Array(1);
  globalThis.crypto.getRandomValues(word);
  return word[0]! / 2 ** 32;
}

/** A requisition number. Tests ordered together share one. */
export function newRequisitionNumber(now: number = Date.now(), random: () => number = secureRandom): string {
  const suffix = Math.floor(random() * 36 ** 3).toString(36).toUpperCase().padStart(3, '0');
  return `REQ-${now.toString(36).toUpperCase()}${suffix}`;
}

/**
 * The orders one requisition covers: those for the same patient that share the
 * anchor's requisition number, oldest first, never a cancelled one. An order
 * with no number stands alone.
 */
export function ordersForRequisition<T extends RequisitionOrder>(all: readonly T[], anchor: T): T[] {
  if (!anchor.requisitionNumber) return anchor.status === 'cancelled' ? [] : [anchor];
  return all.filter((o) => o.requisitionNumber === anchor.requisitionNumber && o.patientId === anchor.patientId && o.status !== 'cancelled');
}

/** What must be fixed before a requisition can be written. */
export const REQUISITION_PROBLEMS = {
  no_tests: 'Choose at least one test.',
  mixed_patients: 'Every test on a requisition must be for the same patient.',
  no_birth_date: 'The chart has no date of birth. Add it to the chart first.',
  no_clinician: 'Add your name to your profile before writing a requisition.',
  no_payment: 'Choose how this requisition is paid.',
} as const;
export type RequisitionProblem = keyof typeof REQUISITION_PROBLEMS;

/** Worth knowing, but the requisition can still be written. */
export const REQUISITION_WARNINGS = {
  no_health_card: 'The chart has no health card number. The lab will ask the patient for it.',
  no_licence: 'Your profile has no licence number, so the requisition will not show one.',
} as const;
export type RequisitionWarning = keyof typeof REQUISITION_WARNINGS;

export function requisitionProblems(input: Pick<RequisitionInput, 'orders' | 'patient' | 'clinician' | 'payment' | 'country' | 'province'>): RequisitionProblem[] {
  const problems: RequisitionProblem[] = [];
  if (!input.orders.length) problems.push('no_tests');
  if (input.orders.some((o) => o.patientId !== input.patient.id)) problems.push('mixed_patients');
  if (!input.patient.dateOfBirth) problems.push('no_birth_date');
  if (!input.clinician.fullName.trim()) problems.push('no_clinician');
  if (labRequisitionRule(input.country, input.province).paymentChoice && !input.payment) problems.push('no_payment');
  return problems;
}

export function requisitionWarnings(input: Pick<RequisitionInput, 'patient' | 'payment' | 'clinician'>): RequisitionWarning[] {
  const warnings: RequisitionWarning[] = [];
  if (input.payment === 'insured' && !input.patient.healthCardNumber) warnings.push('no_health_card');
  if (!input.clinician.licenceNumber?.trim()) warnings.push('no_licence');
  return warnings;
}

const LABELS = {
  en: {
    title: 'LABORATORY REQUISITION', number: 'Requisition no.', date: 'Date', useWith: 'Use with', priority: 'Priority',
    patient: 'PATIENT', name: 'Name', dob: 'Date of birth', sex: 'Sex', card: 'Health card', address: 'Address', phone: 'Phone',
    payment: 'PAYMENT', tests: 'TESTS', reasons: 'REASON FOR TESTING (as entered on the orders)', clinical: 'CLINICAL INFORMATION',
    notes: 'ORDER NOTES', clinician: 'ORDERING CLINICIAN', licence: 'Licence no.', copyTo: 'Copy to',
    routine: 'Routine', urgent: 'Urgent', stat: 'STAT',
  },
  fr: {
    title: 'DEMANDE D’ANALYSES DE LABORATOIRE', number: 'N° de demande', date: 'Date', useWith: 'À utiliser avec', priority: 'Priorité',
    patient: 'PATIENT', name: 'Nom', dob: 'Date de naissance', sex: 'Sexe', card: 'Carte santé', address: 'Adresse', phone: 'Téléphone',
    payment: 'PAIEMENT', tests: 'ANALYSES', reasons: 'MOTIF DES ANALYSES (tel qu’inscrit sur les demandes)', clinical: 'RENSEIGNEMENTS CLINIQUES',
    notes: 'NOTES DES DEMANDES', clinician: 'MÉDECIN DEMANDEUR', licence: 'N° de permis', copyTo: 'Copie à',
    routine: 'Routine', urgent: 'Urgent', stat: 'STAT',
  },
} as const;

const unique = (values: readonly string[]) => [...new Set(values.map((v) => v.trim()).filter(Boolean))];

/** The requisition text. Every line is a chart fact, an order as entered, or something the clinician typed here. */
export function requisitionText(input: RequisitionInput): string {
  const L = LABELS[input.language];
  const rule = labRequisitionRule(input.country, input.province);
  const lines: string[] = [];
  const field = (label: string, value: string | null | undefined) => { if (value?.trim()) lines.push(`${label}: ${value.trim()}`); };

  lines.push(L.title);
  lines.push(`${L.number} ${input.requisitionNumber} · ${L.date}: ${input.date}`);
  if (rule.formName) lines.push(`${L.useWith}: ${rule.formName}`);
  lines.push(`${L.priority}: ${L[requisitionPriority(input.orders)]}`);

  const p = input.patient;
  lines.push('', L.patient);
  field(L.name, `${p.lastName.toUpperCase()}, ${p.firstName}`);
  field(L.dob, p.dateOfBirth);
  field(L.sex, p.gender);
  if (p.healthCardNumber?.trim()) field(L.card, p.healthCardProvince ? `${p.healthCardNumber} (${p.healthCardProvince})` : p.healthCardNumber);
  field(L.address, p.address);
  field(L.phone, p.phone);

  if (input.payment) lines.push('', `${L.payment}: ${requisitionPaymentLabel(input.payment, input.province, input.language)}`);

  lines.push('', L.tests);
  input.orders.forEach((o, i) => {
    const code = o.testCode?.trim() ? ` (${o.testCode.trim()})` : '';
    const pri = labPriority(o.priority);
    lines.push(`${i + 1}. ${o.testName.trim()}${code}${pri === 'routine' ? '' : ` — ${L[pri]}`}`);
  });

  const reasons = unique(input.orders.map((o) => o.orderingDiagnosis ?? ''));
  if (reasons.length) lines.push('', L.reasons, ...reasons.map((r) => `- ${r}`));

  if (input.clinicalInformation.trim()) lines.push('', L.clinical, input.clinicalInformation.trim());

  const notes = input.orders.filter((o) => o.notes?.trim()).map((o) => `- ${o.testName.trim()}: ${o.notes!.trim()}`);
  if (notes.length) lines.push('', L.notes, ...notes);

  lines.push('', L.clinician, input.clinician.fullName.trim());
  const licence = input.clinician.licenceNumber?.trim();
  if (licence) lines.push(`${input.clinician.college?.trim() ? `${input.clinician.college.trim()} ` : ''}${L.licence} ${licence}`);
  field(L.copyTo, input.copyTo);

  return lines.join('\n');
}
