import { describe, expect, it } from 'vitest';
import {
  activeDirectives, breachDuties, breachRegulator, breachRetentionUntil, breachesInYear, ipcAnnualReportDue, isDirectiveActive,
  type BreachRecord,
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
