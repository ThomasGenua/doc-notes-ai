import { usDate } from './usFormats';

export type Suggestion = { system: 'CPT' | 'ICD-10-CM'; code: string; quote: string };
export type ReviewedCode = Suggestion & { modifiers?: string[]; units?: number };
export interface Review { date: string; pos: string; codes: ReviewedCode[] }
export interface Superbill {
  details: { practice: string; practice_address: string | null; practice_npi: string; provider: string; provider_npi: string;
    first_name: string; last_name: string; date_of_birth: string | null; address: string | null; us_state: string | null; us_zip: string | null };
  insurance: { is_primary: boolean; payer_name: string; member_id: string; group_number: string | null; subscriber_name: string | null; relationship_to_patient: string | null; plan_type: string | null }[];
  date: string; pos: string; codes: Omit<ReviewedCode,'quote'>[];
}
export const BILLER_FOOTER = 'Prepared for your biller. GPTDoc does not submit claims.';

export function summaryRows(bill: Superbill): string[][] {
  const d = bill.details;
  const rows = [
    ['Practice',d.practice],['Practice address',d.practice_address ?? ''],['Organizational NPI',d.practice_npi],
    ['Provider',d.provider],['Individual NPI',d.provider_npi],['Patient',[d.first_name,d.last_name].join(' ')],
    ['Date of birth',usDate(d.date_of_birth ?? '')],['Patient address',[d.address,d.us_state,d.us_zip].filter(Boolean).join(', ')],
    ['Date of service',usDate(bill.date)],['Place of service',bill.pos],
  ];
  for (const plan of bill.insurance) rows.push([plan.is_primary ? 'Primary coverage' : 'Secondary coverage',plan.payer_name],
    ['Member ID',plan.member_id],['Group number',plan.group_number ?? ''],['Subscriber',plan.subscriber_name ?? ''],
    ['Relationship',plan.relationship_to_patient ?? ''],['Plan type',plan.plan_type ?? '']);
  for (const c of bill.codes) {
    rows.push([c.system,c.code]);
    if (c.system === 'CPT') rows.push(['Modifiers',(c.modifiers ?? []).join(', ')],['Units',String(c.units)]);
  }
  return [...rows,[BILLER_FOOTER,'']];
}

export function billerCsv(rows: string[][]): string {
  const escape = (value: string) => {
    const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  return rows.map(row => row.map(escape).join(',')).join('\r\n');
}
