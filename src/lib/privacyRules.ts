/**
 * Privacy breach and consent directive rules for Canadian clinics.
 *
 * Kept in one place with tests so the breach log, its reminders and the chart
 * banner agree. These are record-keeping prompts, not legal advice: the screen
 * tells the doctor to confirm each decision with their privacy officer.
 *
 * - PIPEDA s. 10.3 / Breach of Security Safeguards Regulations: keep a record
 *   of every breach for 24 months; report to the OPC and notify people when
 *   there is a real risk of significant harm (RROSH).
 * - Ontario PHIPA s. 12(2): notify the patient at the first reasonable
 *   opportunity whenever their health information is stolen, lost, or used or
 *   disclosed without authority — whatever the harm. Report to the IPC when a
 *   circumstance in O. Reg. 329/04 s. 6.3 applies, and send the IPC annual
 *   breach statistics by March 1.
 * - Quebec Law 25: keep a register of confidentiality incidents for five years;
 *   notify the Commission d'accès à l'information and the people concerned
 *   when there is a risk of serious injury.
 * - Alberta and BC: report to the provincial commissioner and notify people
 *   when there is a real risk of significant harm, as under PIPEDA.
 */

export type HarmAssessment = 'not_assessed' | 'yes' | 'no';

export interface BreachRecord {
  province: string | null;
  discovered_on: string;
  significant_harm: HarmAssessment;
  ipc_criteria_met: boolean | null;
  patients_notified_on: string | null;
  regulator_notified_on: string | null;
  closed_on: string | null;
}

export type BreachDuty = 'assess_harm' | 'decide_ipc_report' | 'notify_patients' | 'notify_regulator';

export const BREACH_KINDS = {
  lost_or_stolen: 'Lost or stolen (device, paper, files)',
  unauthorized_access: 'Looked at without authority (snooping)',
  unauthorized_disclosure: 'Shared without authority',
  misdirected: 'Sent to the wrong person (fax, email, mail)',
  cyber: 'Cyber attack or ransomware',
  other: 'Other',
} as const;
export type BreachKind = keyof typeof BREACH_KINDS;

/** Who a breach is reported to, by province. */
export function breachRegulator(province: string | null | undefined): string {
  switch (province) {
    case 'ON': return 'Information and Privacy Commissioner of Ontario (IPC)';
    case 'QC': return 'Commission d’accès à l’information du Québec (CAI)';
    case 'AB': return 'Office of the Information and Privacy Commissioner of Alberta';
    case 'BC': return 'Office of the Information and Privacy Commissioner for British Columbia';
    default: return 'Office of the Privacy Commissioner of Canada (OPC)';
  }
}

/** The harm test's name, by province: Quebec's law says "serious injury". */
export function harmTestLabel(province: string | null | undefined): string {
  return province === 'QC' ? 'Risk of serious injury' : 'Real risk of significant harm';
}

const addMonths = (date: string, months: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
};

/** The earliest date the record may be discarded: five years in Quebec, 24 months elsewhere. */
export function breachRetentionUntil(discoveredOn: string, province: string | null | undefined): string {
  return addMonths(discoveredOn, province === 'QC' ? 60 : 24);
}

/** What is still owed on a breach. Empty when nothing is outstanding. */
export function breachDuties(b: BreachRecord): BreachDuty[] {
  const duties: BreachDuty[] = [];
  const ontario = b.province === 'ON';
  if (b.significant_harm === 'not_assessed') duties.push('assess_harm');
  if (ontario && b.ipc_criteria_met === null) duties.push('decide_ipc_report');
  // Ontario: every patient whose information was involved is told, harm or not.
  const patientsOwed = ontario || b.significant_harm === 'yes';
  if (patientsOwed && !b.patients_notified_on) duties.push('notify_patients');
  const regulatorOwed = ontario ? b.ipc_criteria_met === true : b.significant_harm === 'yes';
  if (regulatorOwed && !b.regulator_notified_on) duties.push('notify_regulator');
  return duties;
}

export function breachDutyLabel(duty: BreachDuty, province: string | null | undefined): string {
  switch (duty) {
    case 'assess_harm': return `Assess: ${harmTestLabel(province).toLowerCase()}?`;
    case 'decide_ipc_report': return 'Decide whether an O. Reg. 329/04 s. 6.3 circumstance applies (IPC report)';
    case 'notify_patients': return 'Notify the affected patients';
    case 'notify_regulator': return `Report to the ${breachRegulator(province)}`;
  }
}

/** Ontario custodians send the IPC last calendar year's breach statistics by March 1. */
export function ipcAnnualReportDue(today: string): { forYear: number; due: string } {
  const year = Number(today.slice(0, 4));
  const thisYearsDue = `${year}-03-01`;
  return today <= thisYearsDue ? { forYear: year - 1, due: thisYearsDue } : { forYear: year, due: `${year + 1}-03-01` };
}

/** Breaches discovered in a calendar year, for the annual statistics. */
export function breachesInYear<T extends { discovered_on: string }>(breaches: readonly T[], year: number): T[] {
  return breaches.filter((b) => b.discovered_on.startsWith(`${year}-`));
}

export const DIRECTIVE_LABELS = {
  withhold_all: 'Withhold all of the record from other providers',
  withhold_from_people: 'Withhold from named people or providers',
  withhold_records: 'Withhold specific records (e.g. a visit, a test, a diagnosis)',
  withdraw_consent_to_share: 'Withdraw consent to share for care (no implied consent)',
} as const;
export type DirectiveKind = keyof typeof DIRECTIVE_LABELS;

export interface DirectiveRecord {
  effective_on: string;
  withdrawn_on: string | null;
}

/** In force on `today`: started, and not withdrawn on or before today. */
export function isDirectiveActive(d: DirectiveRecord, today: string): boolean {
  return d.effective_on <= today && (!d.withdrawn_on || d.withdrawn_on > today);
}

export function activeDirectives<T extends DirectiveRecord>(directives: readonly T[], today: string): T[] {
  return directives.filter((d) => isDirectiveActive(d, today));
}

/*
 * Patient requests for a copy of their record, or for it to be deleted.
 *
 * - Response time: 30 days under PHIPA s. 54(2), PIPEDA s. 8(3), Alberta HIA
 *   s. 12 and Quebec's private-sector act s. 32. BC PIPA s. 29 counts 30
 *   "days" that exclude Saturdays and holidays; we count weekdays only, which
 *   lands on or before the real deadline when a holiday falls in between.
 * - Deletion: physicians must keep the clinical record for a minimum time set
 *   by their college / regulation, so a deletion request inside that time is
 *   refused for the clinical record (the patient may ask for a correction or
 *   file a statement of disagreement instead). Contact details used for
 *   reminders or messages can still be removed, which is a partial response.
 */

export const DATA_REQUEST_KINDS = {
  export: 'A copy of their record (access request)',
  deletion: 'Delete their information',
} as const;
export type DataRequestKind = keyof typeof DATA_REQUEST_KINDS;

export const DATA_REQUEST_STATUSES = {
  open: 'Open',
  fulfilled: 'Done',
  partly_fulfilled: 'Partly done',
  refused: 'Refused',
} as const;
export type DataRequestStatus = keyof typeof DATA_REQUEST_STATUSES;

const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The date a response is owed by: 30 days, or 30 weekdays in BC. */
export function dataRequestDueDate(receivedOn: string, province: string | null | undefined): string {
  if (province !== 'BC') return addDays(receivedOn, 30);
  let date = receivedOn;
  for (let counted = 0; counted < 30;) {
    date = addDays(date, 1);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) counted += 1;
  }
  return date;
}

export function isDataRequestOverdue(r: { status: DataRequestStatus; received_on: string; province: string | null }, today: string): boolean {
  return r.status === 'open' && dataRequestDueDate(r.received_on, r.province) < today;
}

export interface RetentionInput {
  province: string | null | undefined;
  /** The latest entry in the chart (a note, an edit to the chart). */
  lastEntryOn: string;
  dateOfBirth: string | null | undefined;
}

/**
 * The earliest date the clinical record may be destroyed.
 *
 * - ON (O. Reg. 114/94 s. 19, CPSO): 10 years after the last entry, or 10
 *   years after the patient turned 18, whichever is later.
 * - BC (CPSBC): 16 years after the last entry or after the age of majority
 *   (19), whichever is later.
 * - AB (CPSA): 10 years after the last service, or 2 years after the patient
 *   turned 18, whichever is later.
 * - QC (Collège des médecins): at least 5 years after the last service.
 * - Elsewhere: the Ontario rule, as a cautious default; confirm with your
 *   college.
 */
export function clinicalRecordRetentionUntil({ province, lastEntryOn, dateOfBirth }: RetentionInput): string {
  const fromBirthday = (age: number, plusYears: number) =>
    dateOfBirth ? addMonths(dateOfBirth, (age + plusYears) * 12) : '';
  const latest = (...dates: string[]) => dates.filter(Boolean).sort().reverse()[0];
  switch (province) {
    case 'BC': return latest(addMonths(lastEntryOn, 16 * 12), fromBirthday(19, 16));
    case 'AB': return latest(addMonths(lastEntryOn, 10 * 12), fromBirthday(18, 2));
    case 'QC': return addMonths(lastEntryOn, 5 * 12);
    default: return latest(addMonths(lastEntryOn, 10 * 12), fromBirthday(18, 10));
  }
}

export function retentionBasis(province: string | null | undefined): string {
  switch (province) {
    case 'ON': return 'Ontario: 10 years after the last entry, or 10 years after the patient turned 18 (O. Reg. 114/94 s. 19)';
    case 'BC': return 'BC: 16 years after the last entry or after the patient turned 19 (CPSBC)';
    case 'AB': return 'Alberta: 10 years after the last service, or 2 years after the patient turned 18 (CPSA)';
    case 'QC': return 'Quebec: at least 5 years after the last service (Collège des médecins)';
    default: return '10 years after the last entry, or 10 years after the patient turned 18 — confirm your college’s rule';
  }
}

export interface DeletionAssessment {
  retainUntil: string;
  withinRetention: boolean;
  legalHold: boolean;
}

/**
 * Whether a chart may be deleted on `today`. A legal hold always blocks it,
 * and a retention date set on the chart (patients.retention_until) wins when
 * it is later than the college's minimum.
 */
export function assessDeletion(
  input: RetentionInput & { legalHold?: boolean; chartRetentionUntil?: string | null },
  today: string,
): DeletionAssessment {
  const minimum = clinicalRecordRetentionUntil(input);
  const retainUntil = input.chartRetentionUntil && input.chartRetentionUntil > minimum ? input.chartRetentionUntil : minimum;
  const legalHold = Boolean(input.legalHold);
  return { retainUntil, legalHold, withinRetention: legalHold || today < retainUntil };
}

/**
 * The responses open to a request. A clinical record still inside its
 * retention period cannot be deleted, so a deletion request can only be
 * refused or partly done (e.g. contact details removed, chart archived).
 */
export function dataRequestOutcomes(kind: DataRequestKind, withinRetention: boolean): Exclude<DataRequestStatus, 'open'>[] {
  if (kind === 'deletion' && withinRetention) return ['partly_fulfilled', 'refused'];
  return ['fulfilled', 'partly_fulfilled', 'refused'];
}

export interface DataRequestResponse {
  kind: DataRequestKind;
  status: DataRequestStatus;
  responded_on: string | null;
  response_note: string | null;
  exported_on: string | null;
}

/** Why a response cannot be saved yet, or null when it can. */
export function dataRequestResponseProblem(r: DataRequestResponse, withinRetention: boolean): string | null {
  if (r.status === 'open') return null;
  if (!dataRequestOutcomes(r.kind, withinRetention).includes(r.status)) {
    return 'The clinical record is still inside its retention period and cannot be deleted. Refuse the request, or record what was removed as partly done.';
  }
  if (!r.responded_on) return 'Add the date you responded to the patient.';
  if (r.kind === 'export' && r.status !== 'refused' && !r.exported_on) return 'Download the record for the patient before marking this done.';
  if (r.status !== 'fulfilled' && !r.response_note?.trim()) {
    return 'Write down what was not done and why. The patient must be told the reason and that they may complain to the privacy commissioner.';
  }
  return null;
}
