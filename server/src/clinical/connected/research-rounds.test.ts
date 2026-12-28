import { it } from 'node:test';
import assert from 'node:assert/strict';
import { literatureRounds } from './research-rounds.js';
import { signedLayout } from '../../documentation/layout-history.js';
import { screenService } from '../../billing/claim-screen.js';

const args = {
  design: 'combined' as const,
  question: 'blood pressure exercise',
  since: '2020',
  maxResults: 5,
};
it('compares designs within one question and one date window, limiting unique PMIDs fairly', async () => {
  const queries: string[] = [];
  const data = [
    ['11', '12', '13'],
    ['22', '11', '23'],
    ['33', '34'],
    ['22', '44'],
  ];
  const res = await literatureRounds(args, async (q, n) => {
    queries.push(q);
    assert.equal(n, 5);
    assert.match(q, /2020\/01\/01/);
    assert.match(q, /pressure\[Title\/Abstract\]/);
    return JSON.stringify({ esearchresult: { count: '40', idlist: data.shift() } });
  });
  assert.equal(queries.length, 4);
  assert.match(queries[0]!, /Guideline/);
  assert.match(queries[1]!, /Meta-Analysis/);
  assert.match(queries[2]!, /Randomized/);
  assert.doesNotMatch(queries[3]!, /Publication Type/);
  assert.deepEqual(res.ids, ['11', '22', '33', '12', '34']);
  assert.deepEqual(res.manifest[1]?.pmids, ['22', '11']);
  assert.equal(res.manifest[3]?.total, 40);
  assert.equal(res.total, 8);
});
it('distinguishes zero matches from a failed round', async () => {
  const empty = JSON.stringify({ esearchresult: { count: '0', idlist: [] } });
  const res = await literatureRounds({ ...args, design: 'any' }, async () => empty);
  assert.deepEqual(res.ids, []);
  assert.equal(res.manifest.length, 1);
  await assert.rejects(literatureRounds(args, async (q) => (q.includes('Meta-Analysis') ? 'bad' : empty)));
  await assert.rejects(
    literatureRounds(args, async () => JSON.stringify({ esearchresult: { count: '1', idlist: [] } })),
  );
});
it('rejects clinical edits even when all presentation transforms also match', () => {
  const input = 'History:\nNo symptoms\nPlan:\nReview\nReturn';
  const target = 'HISTORY:\nNo symptoms\n\nPLAN:\n1. Review\n2. Return';
  assert.deepEqual(signedLayout(input, target), ['uppercase-headings', 'space-sections', 'numbered-plan']);
  assert.deepEqual(signedLayout(input, target.replace('No symptoms', 'Symptoms')), []);
  assert.deepEqual(signedLayout(input, input), []);
  assert.deepEqual(signedLayout('Plan:\nCheck', 'PLAN:\nCheck'), []);
});
it('suppresses small or mismatched comparisons and displays an interval even for zero denials', () => {
  const item = { code: 'X123A', channel: 'ohip' as const, amount: 1000 };
  const history = { ...item, rejected: 0, total: 10, reason: null };
  assert.equal(screenService(item, { ...history, total: 9 }), null);
  assert.equal(screenService(item, { ...history, channel: 'partner' }), null);
  assert.equal(screenService(item, { ...history, code: 'Y123A' }), null);
  assert.equal(screenService(item, history)?.low, 0);
  assert.equal(screenService(item, history)?.high, 28);
  assert.equal(screenService(item, { ...history, rejected: 10 })?.high, 100);
});
