import { describe, expect, it } from 'vitest';
import { findDuplicateGroups, normalizeName, planMerge, type DuplicateCandidate } from './patientDuplicates';

let n = 0;
const chart = (over: Partial<DuplicateCandidate> & { firstName: string; lastName: string }): DuplicateCandidate => ({
  id: `p${++n}`,
  dateOfBirth: '1980-02-03',
  createdAt: new Date(2024, 0, n),
  ...over,
});

describe('normalizeName', () => {
  it('ignores accents, case, spaces, hyphens and apostrophes', () => {
    expect(normalizeName('  Zoë ')).toBe('zoe');
    expect(normalizeName("O'Brien-Smith")).toBe('obriensmith');
    expect(normalizeName('Jean  Luc')).toBe(normalizeName('Jean-Luc'));
    expect(normalizeName('JOSÉ')).toBe(normalizeName('jose'));
    expect(normalizeName(null)).toBe('');
  });

  it('keeps non-Latin names apart rather than reducing them to nothing', () => {
    expect(normalizeName('王芳')).toBe('王芳');
    expect(normalizeName('王芳')).not.toBe(normalizeName('李娜'));
  });
});

describe('finding duplicate charts', () => {
  it('groups the same name with the same date of birth, ignoring accents and case', () => {
    const groups = findDuplicateGroups([
      chart({ firstName: 'José', lastName: 'Tremblay' }),
      chart({ firstName: 'jose', lastName: 'TREMBLAY ' }),
      chart({ firstName: 'Ada', lastName: 'Okoye' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.members).toHaveLength(2);
    expect(groups[0]!.members.every((m) => m.tickedByDefault && !m.weak)).toBe(true);
  });

  it('never groups twins: the same name and a different date of birth are two people', () => {
    expect(
      findDuplicateGroups([
        chart({ firstName: 'Sam', lastName: 'Lee', dateOfBirth: '2010-05-01', phone: '416-555-0100' }),
        chart({ firstName: 'Sam', lastName: 'Lee', dateOfBirth: '1982-05-01', phone: '416-555-0100' }),
      ]),
    ).toEqual([]);
  });

  it('never groups on a shared phone or email alone', () => {
    // A household landline; a parent’s email on a child’s chart.
    expect(
      findDuplicateGroups([
        chart({ firstName: 'Ada', lastName: 'Okoye', phone: '(416) 555-0100', email: 'family@example.com' }),
        chart({ firstName: 'Ben', lastName: 'Okoye', phone: '416-555-0100', email: 'Family@Example.com' }),
      ]),
    ).toEqual([]);
  });

  it('shows a shared phone or email as supporting evidence inside a group', () => {
    const [group] = findDuplicateGroups([
      chart({ firstName: 'Ada', lastName: 'Okoye', phone: '(416) 555-0100', email: 'a@example.com' }),
      chart({ firstName: 'Ada', lastName: 'Okoye', phone: '416.555.0100', email: 'A@example.com' }),
    ]);
    expect(group!.members[0]!.reasons).toEqual(['name', 'dob', 'phone', 'email']);
  });

  it('does not treat a short or empty phone number as a match', () => {
    const [group] = findDuplicateGroups([
      chart({ firstName: 'Ada', lastName: 'Okoye', phone: '123' }),
      chart({ firstName: 'Ada', lastName: 'Okoye', phone: '123' }),
    ]);
    expect(group!.members[0]!.reasons).toEqual(['name', 'dob']);
  });

  it('treats a chart with no date of birth as a weak match that is not ticked', () => {
    const [group] = findDuplicateGroups([
      chart({ firstName: 'Ada', lastName: 'Okoye' }),
      chart({ firstName: 'Ada', lastName: 'Okoye', dateOfBirth: null }),
    ]);
    const weak = group!.members.find((m) => m.weak)!;
    expect(weak.tickedByDefault).toBe(false);
    expect(weak.reasons).toContain('noDob');
    // The dated chart is the one suggested to keep.
    expect(group!.suggestedKeepId).toBe(group!.members.find((m) => !m.weak)!.patient.id);
  });

  it('does not guess which of two people an undated chart belongs to', () => {
    // Two Sam Lees with different birthdays and one with none: it could be either.
    expect(
      findDuplicateGroups([
        chart({ firstName: 'Sam', lastName: 'Lee', dateOfBirth: '2010-05-01' }),
        chart({ firstName: 'Sam', lastName: 'Lee', dateOfBirth: '1982-05-01' }),
        chart({ firstName: 'Sam', lastName: 'Lee', dateOfBirth: null }),
      ]),
    ).toEqual([]);
  });

  it('lists two undated charts of one name as a weak group, and ticks neither', () => {
    const [group] = findDuplicateGroups([
      chart({ firstName: 'Ada', lastName: 'Okoye', dateOfBirth: null }),
      chart({ firstName: 'Ada', lastName: 'Okoye', dateOfBirth: undefined }),
    ]);
    expect(group!.members.every((m) => m.weak && !m.tickedByDefault)).toBe(true);
  });

  it('keeps a chart on legal hold in the group but locked and unticked', () => {
    const [group] = findDuplicateGroups([
      chart({ firstName: 'Ada', lastName: 'Okoye', legalHold: true }),
      chart({ firstName: 'Ada', lastName: 'Okoye' }),
      chart({ firstName: 'Ada', lastName: 'Okoye' }),
    ]);
    const held = group!.members.find((m) => m.locked)!;
    expect(held.tickedByDefault).toBe(false);
    expect(group!.suggestedKeepId).not.toBe(held.patient.id);
  });

  it('suggests nothing to keep when only one chart in the group can be merged', () => {
    const [group] = findDuplicateGroups([
      chart({ firstName: 'Ada', lastName: 'Okoye', legalHold: true }),
      chart({ firstName: 'Ada', lastName: 'Okoye' }),
    ]);
    expect(group!.suggestedKeepId).toBeNull();
  });

  it('suggests keeping the chart with the longest history', () => {
    const older = chart({ firstName: 'Ada', lastName: 'Okoye', createdAt: new Date(2019, 0, 1) });
    const newer = chart({ firstName: 'Ada', lastName: 'Okoye', createdAt: new Date(2025, 0, 1) });
    expect(findDuplicateGroups([newer, older])[0]!.suggestedKeepId).toBe(older.id);
  });

  it('reads a date of birth given as a Date the same as the string', () => {
    expect(
      findDuplicateGroups([
        chart({ firstName: 'Ada', lastName: 'Okoye', dateOfBirth: new Date(1980, 1, 3) }),
        chart({ firstName: 'Ada', lastName: 'Okoye', dateOfBirth: '1980-02-03' }),
      ]),
    ).toHaveLength(1);
  });

  it('puts confirmed groups before weak ones', () => {
    const groups = findDuplicateGroups([
      chart({ firstName: 'Zed', lastName: 'Ahmad', dateOfBirth: null }),
      chart({ firstName: 'Zed', lastName: 'Ahmad', dateOfBirth: null }),
      chart({ firstName: 'Ada', lastName: 'Okoye' }),
      chart({ firstName: 'Ada', lastName: 'Okoye' }),
    ]);
    expect(groups.map((g) => g.members[0]!.weak)).toEqual([false, true]);
  });

  it('ignores charts with no name', () => {
    expect(findDuplicateGroups([chart({ firstName: '', lastName: '' }), chart({ firstName: '', lastName: '' })])).toEqual([]);
  });
});

describe('planning a merge from what is ticked', () => {
  const a = chart({ firstName: 'Ada', lastName: 'Okoye' });
  const b = chart({ firstName: 'Ada', lastName: 'Okoye' });
  const c = chart({ firstName: 'Ada', lastName: 'Okoye', legalHold: true });
  const [group] = findDuplicateGroups([a, b, c]);

  it('merges only the ticked charts, into the one to keep', () => {
    expect(planMerge(group!, a.id, new Set([b.id]))).toEqual({ keepId: a.id, duplicateIds: [b.id] });
  });

  it('never merges an unticked chart', () => {
    expect(planMerge(group!, a.id, new Set())).toBeNull();
  });

  it('never merges the keeper into itself, even if it is ticked', () => {
    expect(planMerge(group!, a.id, new Set([a.id]))).toBeNull();
    expect(planMerge(group!, a.id, new Set([a.id, b.id]))!.duplicateIds).toEqual([b.id]);
  });

  it('never includes a chart on legal hold, ticked or not', () => {
    expect(planMerge(group!, a.id, new Set([b.id, c.id]))!.duplicateIds).toEqual([b.id]);
    expect(planMerge(group!, c.id, new Set([a.id, b.id]))).toBeNull();
  });

  it('ignores an id from outside the group', () => {
    expect(planMerge(group!, a.id, new Set(['someone-else']))).toBeNull();
  });
});
