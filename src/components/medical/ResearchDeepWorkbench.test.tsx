// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ResearchDeepWorkbench } from './ResearchDeepWorkbench';
import { ResearchCollections } from './ResearchCollections';
import type { LiteratureSource } from '@/lib/literatureReview';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/connectedWorkflows', () => ({ useWorkflowClient: () => ({ run, busy: false, error: '' }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  run.mockReset();
});

const reference = {
  pmid: '234',
  hash: 'b'.repeat(64),
  title: 'Synthetic trial',
  journal: 'Journal',
  date: '2020',
  url: 'https://untrusted.invalid',
};
const quote = 'The study followed 100 adults.';
const source: LiteratureSource = {
  ...reference,
  abstract: quote,
  authors: [],
  notices: [],
  publicationTypes: [],
  pmcid: null,
  openAccessExcerpt: null,
  evidenceTier: 'randomized_trial',
};
const thread = {
  id: 'saved',
  version: 2,
  title: 'Saved search',
  mode: 'cited_chat',
  payload: {
    question: 'What did the trial report?',
    queryUsed: 'trial',
    sources: [reference],
    selected: ['234'],
    turns: [{ mode: 'model', question: 'How many adults?', claims: [{ quote, pmid: '234' }] }],
  },
};
const checkText = 'Retrieve and check saved references';

async function openSaved() {
  run.mockResolvedValueOnce({ items: [thread] });
  render(<ResearchDeepWorkbench scope="scope" />);
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Saved literature threads'));
  fireEvent.click(await screen.findByText(thread.title));
  expect(run.mock.calls).toEqual([['research-deep/thread-list', { archived: false }]]);
  expect(screen.getByText(/Saved copy\./)).toBeTruthy();
  expect(screen.queryByText('Abstract')).toBeNull();
  expect(screen.getByText('Synthetic trial').getAttribute('href')).toBe(
    'https://pubmed.ncbi.nlm.nih.gov/234/',
  );
  expect((screen.getByText('Save thread privately').closest('button') as HTMLButtonElement).disabled).toBe(
    true,
  );
}

it('opens offline, rechecks IDs on request and binds model approval to this question and source selection', async () => {
  await openSaved();
  run.mockResolvedValueOnce({
    sources: [source],
    retrievedAt: '2026-02-03',
    followupProvider: 'example.test',
  });
  fireEvent.click(screen.getByText(checkText));
  expect(await screen.findByText('Quote matched')).toBeTruthy();
  fireEvent.click(screen.getByText(/View passage in context/));
  expect(document.querySelector('details[open] mark')?.textContent).toBe(quote);
  expect(run).toHaveBeenLastCalledWith('research-deep/reload-sources', {
    ids: ['234'],
    includePmcOpenAccess: true,
    confirmed: true,
  });
  const entry = screen.getByLabelText('Multi-turn literature follow-up');
  fireEvent.change(entry, { target: { value: 'What population?' } });
  const approval = screen.getByLabelText(/Send this patient-free question/) as HTMLInputElement;
  fireEvent.click(approval);
  fireEvent.change(entry, { target: { value: 'How many participants?' } });
  expect(approval.checked).toBe(false);
  fireEvent.click(approval);
  const checkbox = screen.getByLabelText('Include in Deep Evidence Brief');
  fireEvent.click(checkbox);
  fireEvent.click(checkbox);
  const button = screen.getByRole('button', {
    name: 'Ask the model about these sources',
  }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/Send this patient-free question/));
  run.mockResolvedValueOnce({ claims: [{ pmid: '234', answer: '100 adults.', quote }] });
  fireEvent.click(button);
  expect(await screen.findByText('100 adults.')).toBeTruthy();
  expect(run).toHaveBeenLastCalledWith('research/follow-up', {
    question: 'How many participants?',
    previousQuestions: ['How many adults?'],
    confirmed: true,
    noPatientData: true,
    sources: [{ pmid: source.pmid, hash: source.hash }],
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByText(thread.title));
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByText('100 adults.')).toBeTruthy();
});

it('blocks stale evidence, shows missing quotes, and prevents a fork from overwriting the saved thread', async () => {
  await openSaved();
  run.mockResolvedValueOnce({
    sources: [{ ...source, hash: 'a'.repeat(64), abstract: 'A different sample was recruited.' }],
    retrievedAt: '2026-02-03',
  });
  fireEvent.click(screen.getByText(checkText));
  expect(await screen.findByText(/Record changed/)).toBeTruthy();
  expect(screen.getByText(/Quotation unavailable/)).toBeTruthy();
  fireEvent.click(screen.getByText('Start with current records'));
  expect(screen.queryByText('How many adults?')).toBeNull();
  expect(screen.getByText('A different sample was recruited.')).toBeTruthy();
  expect(run).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByLabelText(/I confirmed this general clinical question/));
  run.mockResolvedValueOnce({ id: 'new', version: 1 }).mockResolvedValueOnce({ items: [] });
  fireEvent.click(screen.getByText('Save thread privately'));
  await screen.findByText('Research thread saved privately.');
  expect(run.mock.calls[2][0]).toBe('research-deep/thread-save');
  expect(run.mock.calls[2][1]).toMatchObject({
    expectedVersion: 0,
    payload: { turns: [], selected: ['234'] },
  });
  expect(run.mock.calls[2][1].id).not.toBe(thread.id);
});
it('keeps retracted sources visible for review and unavailable for synthesis or export', async () => {
  await openSaved();
  run.mockResolvedValueOnce({
    sources: [{ ...source, notices: ['RIN: Synthetic notice'] }],
    retrievedAt: '2026-02-03',
  });
  fireEvent.click(screen.getByText(checkText));
  fireEvent.click(await screen.findByText('Start with current records'));
  expect(screen.getByText('Publication notice')).toBeTruthy();
  expect(screen.queryByLabelText('Include in Deep Evidence Brief')).toBeNull();
  expect((screen.getByText('Export selected citations (RIS)') as HTMLButtonElement).disabled).toBe(true);
});

it('creates a private reading list from metadata, updates it with a version and opens a selected subset', async () => {
  const open = vi.fn();
  run.mockResolvedValueOnce({ items: [] });
  render(<ResearchCollections scope="owner" open={open} sources={[source]} busy={false} />);
  fireEvent.click(screen.getByText('Private reading lists'));
  const title = await screen.findByLabelText('Title');
  fireEvent.change(title, { target: { value: 'Methods' } });
  const save = screen.getByText(/Save list with selected sources/) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/This list contains public references only/));
  run.mockResolvedValueOnce({ id: 'myList', version: 1 });
  fireEvent.click(save);
  await screen.findByLabelText('Starred 234');
  const entry = { pmid: source.pmid, hash: source.hash, title: source.title, starred: false, read: false };
  expect(run.mock.calls[1][1].entries).toEqual([entry]);
  run.mockResolvedValueOnce({ id: 'myList', version: 2 });
  fireEvent.click(screen.getByLabelText('Starred 234'));
  await waitFor(() => expect(screen.getByLabelText('Starred 234').getAttribute('aria-pressed')).toBe('true'));
  expect(run.mock.calls[2][1]).toMatchObject({
    id: 'myList',
    expectedVersion: 1,
    entries: [{ ...entry, starred: true }],
  });
  fireEvent.click(screen.getByLabelText('PMID 234'));
  fireEvent.click(screen.getByText(/Open selected references/));
  expect(open).toHaveBeenCalledWith([{ ...entry, starred: true }]);
  run.mockResolvedValueOnce({ id: 'myList', version: 3 });
  fireEvent.click(screen.getByText('Delete reading list'));
  expect(run).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByText('Confirm deletion'));
  await waitFor(() => expect(screen.queryByLabelText('Starred 234')).toBeNull());
  expect(run).toHaveBeenLastCalledWith('research-deep/collection-delete', {
    id: 'myList',
    expectedVersion: 2,
    confirmed: true,
  });
});
