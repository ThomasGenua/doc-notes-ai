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
