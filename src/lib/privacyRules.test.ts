import { describe, expect, it } from 'vitest';
import {
  activeDirectives, assessDeletion, breachDuties, breachRegulator, breachRetentionUntil, breachesInYear, clinicalRecordRetentionUntil,
  dataRequestDueDate, dataRequestOutcomes, dataRequestResponseProblem, ipcAnnualReportDue, isDataRequestOverdue, isDirectiveActive,
  type BreachRecord, type DataRequestResponse,
} from './privacyRules';

const breach = (over: Partial<BreachRecord> = {}): BreachRecord => ({
  province: 'BC', discovered_on: '2026-11-01', significant_harm: 'no', ipc_criteria_met: null,
  patients_notified_on: null, regulator_notified_on: null, closed_on: null, ...over,
});

describe('breach record retention', () => {
  it('keeps a record 24 months under PIPEDA', () => {
    expect(breachRetentionUntil('2026-11-01', 'ON')).toBe('2028-11-01');
    expect(breachRetentionUntil('2026-11-01', null)).toBe('2028-11-01');
  });

  it('keeps a Quebec record five years (Law 25)', () => {
    expect(breachRetentionUntil('2026-11-01', 'QC')).toBe('2031-11-01');
  });

  it('handles month ends', () => {
    expect(breachRetentionUntil('2024-02-29', 'AB')).toBe('2026-02-28');
  });
});

describe('who a breach is reported to', () => {
  it('names the provincial commissioner, else the federal one', () => {
    expect(breachRegulator('ON')).toMatch(/Ontario \(IPC\)/);
    expect(breachRegulator('QC')).toMatch(/CAI/);
    expect(breachRegulator('NS')).toMatch(/Canada \(OPC\)/);
  });
});

describe('what is still owed on a breach', () => {
  it('asks for the harm assessment first', () => {
    expect(breachDuties(breach({ significant_harm: 'not_assessed' }))).toEqual(['assess_harm']);
  });

  it('outside Ontario, notifies people and the commissioner only when there is significant harm', () => {
    expect(breachDuties(breach({ significant_harm: 'no' }))).toEqual([]);
    expect(breachDuties(breach({ significant_harm: 'yes' }))).toEqual(['notify_patients', 'notify_regulator']);
    expect(breachDuties(breach({ significant_harm: 'yes', patients_notified_on: '2026-11-02', regulator_notified_on: '2026-11-03' }))).toEqual([]);
  });

  it('in Ontario, always notifies the patients, even with no significant harm (PHIPA s. 12(2))', () => {
    expect(breachDuties(breach({ province: 'ON', significant_harm: 'no', ipc_criteria_met: false }))).toEqual(['notify_patients']);
  });

  it('in Ontario, reports to the IPC when an O. Reg. 329/04 s. 6.3 circumstance applies', () => {
    expect(breachDuties(breach({ province: 'ON', ipc_criteria_met: null, patients_notified_on: '2026-11-02' }))).toEqual(['decide_ipc_report']);
    expect(breachDuties(breach({ province: 'ON', ipc_criteria_met: true, patients_notified_on: '2026-11-02' }))).toEqual(['notify_regulator']);
  });

  it('applies the same harm test in Quebec (risk of serious injury)', () => {
    expect(breachDuties(breach({ province: 'QC', significant_harm: 'yes' }))).toEqual(['notify_patients', 'notify_regulator']);
  });
});

describe('Ontario annual breach statistics', () => {
  it('are due March 1 for the previous calendar year', () => {
    expect(ipcAnnualReportDue('2027-02-15')).toEqual({ forYear: 2026, due: '2027-03-01' });
    expect(ipcAnnualReportDue('2027-03-01')).toEqual({ forYear: 2026, due: '2027-03-01' });
    expect(ipcAnnualReportDue('2026-11-09')).toEqual({ forYear: 2026, due: '2027-03-01' });
  });

  it('count breaches by the year they were discovered', () => {
    const list = [{ discovered_on: '2026-01-05' }, { discovered_on: '2025-12-31' }, { discovered_on: '2026-11-01' }];
    expect(breachesInYear(list, 2026)).toHaveLength(2);
  });
});

describe('consent directives', () => {
  it('are in force from their start date until the day they are withdrawn', () => {
    expect(isDirectiveActive({ effective_on: '2026-11-01', withdrawn_on: null }, '2026-11-09')).toBe(true);
    expect(isDirectiveActive({ effective_on: '2026-11-10', withdrawn_on: null }, '2026-11-09')).toBe(false);
    expect(isDirectiveActive({ effective_on: '2026-11-01', withdrawn_on: '2026-11-09' }, '2026-11-09')).toBe(false);
    expect(isDirectiveActive({ effective_on: '2026-11-01', withdrawn_on: '2026-11-10' }, '2026-11-09')).toBe(true);
  });

  it('lists only the ones in force', () => {
    const list = [{ effective_on: '2026-01-01', withdrawn_on: '2026-06-01' }, { effective_on: '2026-06-01', withdrawn_on: null }];
    expect(activeDirectives(list, '2026-11-09')).toEqual([list[1]]);
  });
});

describe('directive wording', () => {
  it('the chart warning uses the same wording as the privacy screen', async () => {
    const { DIRECTIVE_LABELS } = await import('./privacyRules');
    const { UI_MESSAGES } = await import('./uiMessages');
    for (const label of Object.values(DIRECTIVE_LABELS)) expect(UI_MESSAGES).toHaveProperty([label]);
  });
});

describe('patient data request deadlines', () => {
  it('gives 30 calendar days outside BC', () => {
    expect(dataRequestDueDate('2026-11-16', 'ON')).toBe('2026-12-16');
    expect(dataRequestDueDate('2026-01-31', null)).toBe('2026-03-02');
  });

  it('counts 30 weekdays in BC (PIPA)', () => {
    // Monday 2026-11-16 + 30 weekdays = six full weeks later, Monday 2026-12-28.
    expect(dataRequestDueDate('2026-11-16', 'BC')).toBe('2026-12-28');
    // A Saturday start does not count the weekend.
    expect(dataRequestDueDate('2026-11-14', 'BC')).toBe('2026-12-25');
  });

  it('is overdue only while open and past the due date', () => {
    const r = { status: 'open' as const, received_on: '2026-10-01', province: 'ON' };
    expect(isDataRequestOverdue(r, '2026-10-31')).toBe(false);
    expect(isDataRequestOverdue(r, '2026-11-01')).toBe(true);
    expect(isDataRequestOverdue({ ...r, status: 'refused' }, '2026-11-01')).toBe(false);
  });
});

describe('clinical record retention', () => {
  it('Ontario: 10 years after the last entry for an adult', () => {
    expect(clinicalRecordRetentionUntil({ province: 'ON', lastEntryOn: '2026-11-16', dateOfBirth: '1970-05-01' })).toBe('2036-11-16');
  });

  it('Ontario: 10 years after turning 18 for a child, when that is later', () => {
    expect(clinicalRecordRetentionUntil({ province: 'ON', lastEntryOn: '2026-11-16', dateOfBirth: '2020-03-10' })).toBe('2048-03-10');
  });

  it('BC: 16 years after the last entry or after turning 19', () => {
    expect(clinicalRecordRetentionUntil({ province: 'BC', lastEntryOn: '2026-11-16', dateOfBirth: '1970-05-01' })).toBe('2042-11-16');
    expect(clinicalRecordRetentionUntil({ province: 'BC', lastEntryOn: '2026-11-16', dateOfBirth: '2020-03-10' })).toBe('2055-03-10');
  });

  it('Alberta: 10 years, or 2 years after turning 18', () => {
    expect(clinicalRecordRetentionUntil({ province: 'AB', lastEntryOn: '2026-11-16', dateOfBirth: '2020-03-10' })).toBe('2040-03-10');
    expect(clinicalRecordRetentionUntil({ province: 'AB', lastEntryOn: '2026-11-16', dateOfBirth: '2010-03-10' })).toBe('2036-11-16');
  });

  it('Quebec: 5 years after the last service', () => {
    expect(clinicalRecordRetentionUntil({ province: 'QC', lastEntryOn: '2026-11-16', dateOfBirth: '2020-03-10' })).toBe('2031-11-16');
  });

  it('defaults to the Ontario rule and copes without a birth date', () => {
    expect(clinicalRecordRetentionUntil({ province: 'MB', lastEntryOn: '2026-11-16', dateOfBirth: null })).toBe('2036-11-16');
  });
});

describe('whether a chart may be deleted', () => {
  const adult = { province: 'ON', lastEntryOn: '2016-01-01', dateOfBirth: '1960-01-01' };

  it('allows it from the retention date on', () => {
    expect(assessDeletion(adult, '2025-12-31')).toEqual({ retainUntil: '2026-01-01', withinRetention: true, legalHold: false });
    expect(assessDeletion(adult, '2026-01-01').withinRetention).toBe(false);
  });

  it('keeps a chart under legal hold whatever its age', () => {
    expect(assessDeletion({ ...adult, legalHold: true }, '2040-01-01').withinRetention).toBe(true);
  });

  it('uses a later retention date set on the chart', () => {
    expect(assessDeletion({ ...adult, chartRetentionUntil: '2030-06-30' }, '2027-01-01'))
      .toEqual({ retainUntil: '2030-06-30', withinRetention: true, legalHold: false });
    expect(assessDeletion({ ...adult, chartRetentionUntil: '2020-01-01' }, '2027-01-01').retainUntil).toBe('2026-01-01');
  });
});

describe('responding to a data request', () => {
  const response = (over: Partial<DataRequestResponse> = {}): DataRequestResponse => ({
    kind: 'export', status: 'fulfilled', responded_on: '2026-11-20', response_note: null, exported_on: '2026-11-20', ...over,
  });

  it('never lets a deletion inside the retention period be marked done', () => {
    expect(dataRequestOutcomes('deletion', true)).toEqual(['partly_fulfilled', 'refused']);
    expect(dataRequestResponseProblem(response({ kind: 'deletion', exported_on: null }), true)).toMatch(/retention period/);
    expect(dataRequestOutcomes('deletion', false)).toContain('fulfilled');
    expect(dataRequestResponseProblem(response({ kind: 'deletion', exported_on: null }), false)).toBeNull();
  });

  it('needs the record downloaded before an access request is done', () => {
    expect(dataRequestResponseProblem(response({ exported_on: null }), true)).toMatch(/Download/);
    expect(dataRequestResponseProblem(response(), true)).toBeNull();
  });

  it('needs a reason for a refusal or partial response, and a response date', () => {
    expect(dataRequestResponseProblem(response({ status: 'refused', exported_on: null }), true)).toMatch(/why/);
    expect(dataRequestResponseProblem(response({ status: 'refused', exported_on: null, response_note: 'Within retention' }), true)).toBeNull();
    expect(dataRequestResponseProblem(response({ responded_on: null }), true)).toMatch(/date/);
  });

  it('accepts an open request as it is', () => {
    expect(dataRequestResponseProblem(response({ status: 'open', responded_on: null, exported_on: null }), true)).toBeNull();
  });
});