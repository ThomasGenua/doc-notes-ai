// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { unsavedWork } from '@/lib/unsavedWork';
import { ResearchReviewInbox } from './ResearchReviewInbox';
import { ResearchEvidenceBrief } from './ResearchEvidenceBrief';

const post = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiPost: post }));
afterEach(() => {
  cleanup();
  unsavedWork.abandon();
  post.mockReset();
});
const today = '2026-09-24',
  hash = 'a'.repeat(64),
  pmid = '999';
const url = `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
const item = (id: string) => ({
  id,
  version: 1,
  hash,
  name: 'Study ' + id,
  approved: false,
  practice_id: null,
  content: {
    body: `Original text ${id}\n${url}\nSnapshot: ${hash}`,
    revision: 'PubMed abstract appraisal',
    reviewBy: today,
  },
});
const a = item('A'),
  b = item('B');
const citation = {
  pmid,
  title: 'Test paper',
  date: '2020',
  changed: false,
  previousHash: hash,
  currentHash: hash,
  notices: [],
  hasAbstract: true,
  excerpts: [{ quote: 'saved wording', before: 'First ', after: ' in the study.', status: 'matched' }],
};
const changed = {
  ...citation,
  changed: true,
  notices: ['ECI: See PMID: 7654 for details'],
  excerpts: [
    { quote: 'removed wording', status: 'missing' },
    { quote: 'repeated wording', status: 'ambiguous' },
  ],
};
const checks = {
  today,
  checkedAt: '2026-09-24T19:00:00Z',
  appraisals: [
    { libraryId: 'A', libraryHash: hash, clear: true, canRenew: true, consistent: true, items: [citation] },
    { libraryId: 'B', libraryHash: hash, clear: false, canRenew: false, consistent: true, items: [changed] },
  ],
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const set = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const checkButton = /Check selected sources/;
async function load(items: unknown[] = [a, b]) {
  post.mockResolvedValueOnce({ data: { today, items, nextCursor: null } });
  render(<ResearchReviewInbox onLearn={vi.fn()} />);
  click('Load review inbox');
  await screen.findByText('Check saved appraisals');
}
async function compare() {
  post.mockResolvedValueOnce({ data: checks });
  click('Select first five');
  click(checkButton);
  await screen.findByText('Shared publications');
}
async function open() {
  await load();
  await compare();
  fireEvent.click(screen.getByText('Sources match', { exact: false, selector: 'summary' }));
  click('Review for renewal');
  return screen.getByRole('dialog', { name: 'Renew private appraisal' });
}
it('previews distinct IDs, reports each affected version and clears the group on a new selection', async () => {
  await load();
  expect(button(checkButton).hasAttribute('disabled')).toBe(true);
  await compare();
  expect(post.mock.calls[1]).toEqual([
    '/clinical/connected/research/check-appraisals',
    {
      appraisals: [
        { libraryId: 'A', libraryHash: hash },
        { libraryId: 'B', libraryHash: hash },
      ],
      confirmed: true,
    },
  ]);
  expect(screen.getByText('PMID · 999')).toBeTruthy();
  expect(screen.getByText('Study B / Study A')).toBeTruthy();
  expect(screen.getByText('Distinct publications').nextElementSibling?.textContent).toBe('1');
  expect(screen.getByText('saved wording').closest('blockquote')?.textContent).toBe(
    'First saved wording in the study.',
  );
  expect(screen.getByText('Excerpt missing')).toBeTruthy();
  expect(screen.getByText('Excerpt appears more than once')).toBeTruthy();
  expect(screen.getByText(/Open linked publication/).getAttribute('href')).toBe(
    'https://pubmed.ncbi.nlm.nih.gov/7654/',
  );
  fireEvent.click(screen.getByLabelText('Needs review only'));
  expect(screen.queryByText('Review for renewal')).toBeNull();
  expect(screen.getByText('removed wording')).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/Study B · v1/));
  expect(screen.queryByText('removed wording')).toBeNull();
  expect(post).toHaveBeenCalledTimes(2);
});
it('caps the batch at five and excludes manual or ambiguous references', async () => {
  await load([
    ...['A', 'B', 'C', 'D', 'E', 'F'].map(item),
    { ...item('G'), content: { ...a.content, canadianReference: { url: 'https://canada.ca' } } },
    { ...item('H'), content: { ...a.content, body: a.content.body + '\n' + a.content.body } },
  ]);
  click('Select first five');
  expect(screen.getAllByRole('checkbox')).toHaveLength(6);
  expect(screen.getByLabelText(/Study F · v1/).hasAttribute('disabled')).toBe(true);
  expect(post).toHaveBeenCalledTimes(1);
  set('Review window', 'all');
  expect(screen.queryByText('Check saved appraisals')).toBeNull();
});
it('requires a future clinic date and fresh confirmation, preserves edits and uses one ID across retries', async () => {
  const dialog = await open();
  const submit = 'Recheck and save private version';
  const confirm = () => within(dialog).getByRole('checkbox');
  set('Review note', 'Checked the record');
  set('Next review date', today);
  expect(confirm().hasAttribute('disabled')).toBe(true);
  set('Next review date', '2026-09-30');
  fireEvent.click(confirm());
  set('Review note', 'Checked the publication');
  expect(button(submit).hasAttribute('disabled')).toBe(true);
  fireEvent.click(confirm());
  expect(unsavedWork.hasDirty()).toBe(true);
  post
    .mockResolvedValueOnce({ error: { message: 'Temporary failure.' } })
    .mockResolvedValueOnce({ data: { version: 2, reviewBy: '2026-09-30' } });
  click(submit);
  await screen.findByText('Temporary failure.');
  expect((screen.getByLabelText('Review note') as HTMLTextAreaElement).value).toBe('Checked the publication');
  click(submit);
  await screen.findByText(/Private version saved/);
  expect(post.mock.calls[2]).toEqual(post.mock.calls[3]);
  expect(post.mock.calls[3]).toEqual([
    '/clinical/connected/research/renew-appraisal',
    {
      id: expect.any(String),
      libraryId: 'A',
      libraryHash: hash,
      reviewBy: '2026-09-30',
      note: 'Checked the publication',
      confirmed: true,
      noPatientData: true,
    },
  ]);
  expect(unsavedWork.hasDirty()).toBe(false);
  expect(screen.getByText('removed wording')).toBeTruthy();
  expect(screen.queryByLabelText(/Study A · v1/)).toBeNull();
});
it('keeps an unfinished renewal on cancel until explicit discard', async () => {
  await open();
  set('Review note', 'Still editing');
  click('Cancel');
  click('Keep editing');
  expect(screen.getByDisplayValue('Still editing')).toBeTruthy();
  click('Cancel');
  click('Discard review note');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(unsavedWork.hasDirty()).toBe(false);
  expect(post).toHaveBeenCalledTimes(2);
});
it('loads review history locally on demand with a version cursor', async () => {
  await load([a]);
  fireEvent.click(screen.getByText(/Study A · v1/, { selector: 'summary' }));
  post
    .mockResolvedValueOnce({
      data: {
        items: [
          {
            version: 2,
            reviewBy: '2026-09-30',
            review: { reviewedOn: today, note: 'Rechecked limitations' },
          },
        ],
        next: 2,
      },
    })
    .mockResolvedValueOnce({ data: { items: [{ version: 1, reviewBy: today, review: null }], next: null } });
  click('Private review history');
  await screen.findByText('Rechecked limitations');
  click('Older');
  await screen.findByText(/Version 1 ·/);
  expect(post.mock.calls[2]).toEqual([
    '/clinical/connected/research/review-history',
    { libraryId: 'A', libraryHash: hash, before: 2 },
  ]);
  click('Private review history');
  expect(screen.queryByText('Rechecked limitations')).toBeNull();
});
it('keeps flagged publications readable and ineligible for model-assisted synthesis', async () => {
  const source = {
    pmid,
    url,
    hash,
    title: 'Original article',
    journal: 'Journal',
    authors: [],
    date: '2022',
    abstract: 'The original example.',
    notices: [],
    publicationTypes: ['Retracted Publication'],
  };
  post.mockImplementation(async (path: string) => ({
    data: path.endsWith('/search')
      ? { sources: [source], total: '1', queryTranslation: 'General', retrievedAt: new Date().toISOString() }
      : { synthesisEnabled: true, gatewayHost: 'test' },
  }));
  render(<ResearchEvidenceBrief scope="example" query="Test search" approved />);
  click('Retrieve PubMed sources');
  await screen.findByText('Publication notices require review before relying on this source.');
  expect(screen.getByRole('link', { name: 'Original article' }).getAttribute('href')).toBe(url);
  expect(screen.getByLabelText('Include this source').hasAttribute('disabled')).toBe(true);
  expect(post.mock.calls.some(([path]) => path.endsWith('/synthesize'))).toBe(false);
});
