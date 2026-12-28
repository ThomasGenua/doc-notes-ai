import { it, expect } from 'vitest';
import {
  peerFile,
  compareClinics,
  clinicRates,
  auditHistory,
  auditExample,
  auditDay,
  auditCsv,
  inquiryDraft,
  AuditInputError,
  auditHeaders,
} from './ontarioAudit';
import { reviewOntarioHistory } from './provinces';
const end = '2026-03-31';
const sample = auditExample(end);
const services = sample.services.split('\r\n');
it('counts only the current decision, consolidates deposits and keeps programs separate', () => {
  const r = auditHistory(sample, end);
  expect(r.start).toBe('2026-01-01');
  expect(r.summary).toMatchObject({
    visits: 6,
    lines: 6,
    paid: 7500,
    denied: 2,
    rejected: 2400,
    submitted: 1,
    pending: 4000,
    unbilled: 1,
    short: 500,
    shadow: 1,
    differences: 1,
    expected: 3500,
    programPaid: 3300,
    rostered: 2,
  });
  expect(r.patterns).toEqual([{ code: 'X101A', reason: 'EX', count: 2, amount: 2400 }]);
  expect(r.issues.find((i) => i.key === 'V-0002/1')?.flags).toEqual(
    expect.arrayContaining(['frequency', 'duration', 'short']),
  );
  expect(r.issues.find((i) => i.key === 'V-0002/2')?.flags).not.toContain('companion');
  expect(r.issues.find((i) => i.key === 'V-0003/1')?.flags).toContain('companion');
  expect(r.issues.find((i) => i.key === 'R-0AA0')).toMatchObject({ billed: 7500, paid: 7400 });
  const sheet = auditCsv(r, true, 1);
  expect(sheet).not.toMatch(/M-|V-|X100A|EX|R-|Synthetic clinic/);
  expect(sheet.split('\r\n')[1]).toMatch(/^synthetic,2026-01-01,2026-03-31,1,1,1,/);
  expect(() => auditCsv({ ...r, end: '=SUM()' }, false, 0)).toThrow();
  const issue = r.issues.find((i) => i.key === 'V-0003/1')!;
  expect(() => inquiryDraft(issue, '', 'text')).toThrow();
  expect(inquiryDraft(issue, 'Manual', 'Recheck')).toContain('Recheck');
  expect(() => inquiryDraft(r.issues.find((i) => i.key === 'R-0AA0')!, 'text', 'text')).toThrow();
});
it('stops on conflicting or unstructured inputs rather than partially importing', () => {
  for (const invalid of [
    { services: sample.services + '\n' + services[2].replace('4000,paid,4000', '4500,paid,4500') },
    { services: sample.services.replace('M-01AB', '1234567890') },
    { services: sample.services.replace('V-0002', 'Jane') },
    { services: sample.services.replace('2026-03-01', '2026-02-30') },
    { services: sample.services.replace('4000,paid', '42.0,paid') },
    { services: sample.services.replace('4000,paid', '3999,paid') },
    { services: sample.services.replace('M-01AB', 'M-0BCD') },
    { services: sample.services.replace('member', 'health_number') },
    { services: sample.services.replace('AD,R-0AA0', 'AD,R-0AA0,extra') },
    { deposits: sample.deposits + '\nR-0AA0,7500' },
    { roster: sample.roster + '\n' + sample.roster.split('\r\n')[1] },
    { rules: '{}' },
    { rules: JSON.stringify([...JSON.parse(sample.rules), ...JSON.parse(sample.rules)]) },
  ])
    expect(() => auditHistory({ ...sample, ...invalid }, end)).toThrow(AuditInputError);
  expect(() => auditHistory(sample, '')).toThrow(AuditInputError);
});
it('handles replay, void, calendar boundaries, missing comparisons and reversed order', () => {
  const data = [auditHeaders.services, ...services.slice(1).reverse(), services[1], services[2]].join('\n');
  const r = auditHistory({ services: data }, end);
  expect(r.summary.paid).toBe(7500);
  expect(r.summary.replays).toBe(2);
  expect(r.checked).toEqual({ bank: false, rules: false, roster: false });
  expect(r.issues.some((i) => i.flags.includes('roster'))).toBe(true);
  const voided = data + '\nV-0001,M-01AB,2026-03-01,FFS,1,3,X100A,1,25,4000,void,0,,';
  expect(auditHistory({ services: voided }, end).summary.paid).toBe(3500);
  expect(auditDay('2024-03-01', -1)).toBe('2024-02-29');
  const changed = sample.services.replace(/2026-03-01/g, '2025-12-31').replace(/2026-03-13/g, '2026-01-01');
  const check = auditHistory({ ...sample, services: changed }, end);
  expect(check.summary.paid).toBe(3500);
  expect(check.issues.find((i) => i.key === 'V-0002/1')?.flags).toContain('history');
  expect(
    auditHistory({ ...sample, services: changed }, end, '2025-12-01').issues.find((i) => i.key === 'V-0002/1')
      ?.flags,
  ).toContain('frequency');
});
it('checks approved Ontario limits by units, time, rate and exclusions', () => {
  expect(
    reviewOntarioHistory(
      { maxUnits: 1, minutesPerUnit: 10, unitCents: 500, excludes: ['X101A'] },
      { units: 2, minutes: 19, billed: 501 },
      new Set(['X101A']),
      2,
      10,
    ),
  ).toEqual(['rate', 'units', 'duration', 'conflict']);
});
it('suppresses small cells, self-comparisons and duplicate clinics before comparing medians', () => {
  const a = auditHistory(sample, end),
    own = 'B-AAAAAA';
  expect(() => peerFile(a, own)).toThrow();
  Object.assign(a.summary, { decided: 100, denied: 4, visits: 120, unbilled: 30 });
  expect(clinicRates(a)).toEqual({ denied: null, unbilled: 25 });
  const peers = [4, 9, 5, 20, 30, 10].map((n, i) => {
    a.summary.denied = n;
    return peerFile(a, 'B-AAAAA' + i);
  });
  expect(peers[0]).not.toMatch(/M-|V-|R-|paid|units/);
  expect(compareClinics(a, own, peers)).toEqual({
    denied: { median: 10, count: 5 },
    unbilled: { median: 25, count: 6 },
  });
  expect(compareClinics(a, own, peers.slice(0, 5)).denied).toBeNull();
  for (const invalid of [
    peers.slice(0, 4),
    peers.concat(peers[0]),
    peers.concat(peerFile(a, own)),
    peers.concat(peerFile(a, 'B-ABCD12').replace(end, '2026-03-20')),
    peers.concat('{"note":"abc"}'),
  ])
    expect(() => compareClinics(a, own, invalid)).toThrow();
});
it('reads clinic fee book requirements and rejection guidance for the applicable period only', () => {
  const terms = JSON.parse(sample.rules);
  terms[0].rejections = { EX: 'Synthetic guidance' };
  terms[0].codes[1] = {
    code: 'X101A',
    description: 'Service',
    requirements: ['Verify documentation'],
    review: { phrases: ['Synthetic cue'], withAny: ['X100A'] },
  };
  const check = () => auditHistory({ ...sample, rules: JSON.stringify(terms) }, end);
  const row = check().issues.find((i) => i.key === 'V-0003/1');
  expect(row?.flags).toContain('companion');
  expect(row).toMatchObject({ guidance: 'Synthetic guidance', requirements: ['Verify documentation'] });
  terms[0].codes[1].review.withAny = ['X999A'];
  expect(check).toThrow(AuditInputError);
  expect(auditHistory(auditExample('2000-04-01'), '2000-04-01').summary.visits).toBe(6);
});
