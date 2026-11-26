// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  MedicationListInteractionPanel,
  UNCONFIGURED_COPY,
} from './MedicationListInteractionPanel';

const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: api.post }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function addMedication(name: string, din?: string) {
  fireEvent.change(screen.getByLabelText('Medication name'), { target: { value: name } });
  if (din) fireEvent.change(screen.getByLabelText('DIN (optional)'), { target: { value: din } });
  fireEvent.click(screen.getByRole('button', { name: 'Add medication' }));
}

async function checkList() {
  fireEvent.click(screen.getByRole('button', { name: 'Check medications' }));
}

it('says the source is not licensed and never "no interactions found"', async () => {
  api.post.mockResolvedValue({
    data: {
      source: 'unconfigured',
      pairs: [],
      warnings: ['Drug interaction source is not licensed. No interaction data is available.'],
    },
    error: null,
  });
  render(<MedicationListInteractionPanel />);
  addMedication('Warfarin');
  addMedication('Amiodarone');
  await checkList();

  expect(await screen.findByText(UNCONFIGURED_COPY)).toBeTruthy();
  expect(screen.queryByText(/no interactions found/i)).toBeNull();
  expect(screen.queryByText(/combination is safe/i)?.textContent).toContain('not a statement');
});

it('renders a different empty state when the licensed source returns no records', async () => {
  api.post.mockResolvedValue({
    data: {
      source: 'licensed',
      pairs: [],
      warnings: [],
      dataset: 'DrugBank Clinical API',
      retrievedAt: '2026-11-26T15:00:00.000Z',
    },
    error: null,
  });
  render(<MedicationListInteractionPanel />);
  addMedication('Warfarin');
  addMedication('Amiodarone');
  await checkList();

  expect((await screen.findByText(/No interaction records returned/)).textContent).toContain(
    'does not establish that the combination is safe',
  );
  expect(screen.queryByText(UNCONFIGURED_COPY)).toBeNull();
  expect(screen.getAllByText(/DrugBank Clinical API/).length).toBeGreaterThan(0);
});

it('renders duplicate-ingredient warnings even when the source is unconfigured', async () => {
  api.post.mockResolvedValue({
    data: { source: 'unconfigured', pairs: [], warnings: ['Not licensed.'] },
    error: null,
  });
  render(<MedicationListInteractionPanel />);
  addMedication('Amoxicillin');
  addMedication('Amoxicillin/Clavulanate');
  await checkList();

  expect(await screen.findByText(/Shared ingredient: amoxicillin/)).toBeTruthy();
  expect(screen.getByText(UNCONFIGURED_COPY)).toBeTruthy();
});

it('sends only names and DINs and styles contraindicated and major distinctly', async () => {
  api.post.mockResolvedValue({
    data: {
      source: 'licensed',
      pairs: [
        {
          a: 'Warfarin',
          b: 'Amiodarone',
          severity: 'major',
          summary: 'Synthetic major',
          sourceId: 'DBI-2',
        },
        {
          a: 'Warfarin',
          b: 'Synthetic contraindicated drug',
          severity: 'contraindicated',
          summary: 'Synthetic contraindication',
          sourceId: 'DBI-1',
        },
      ],
      warnings: [],
      dataset: 'DrugBank Clinical API',
      retrievedAt: '2026-11-26T15:00:00.000Z',
    },
    error: null,
  });
  render(<MedicationListInteractionPanel />);
  addMedication('Warfarin', '00000001');
  addMedication('Amiodarone', '00000002');
  await checkList();

  expect(api.post).toHaveBeenCalledWith('/terminology/interactions', {
    drugs: [
      { name: 'Warfarin', din: '00000001' },
      { name: 'Amiodarone', din: '00000002' },
    ],
  });

  const contraindicated = await screen.findByText('Warfarin ↔ Synthetic contraindicated drug');
  const major = screen.getByText('Warfarin ↔ Amiodarone');
  expect(contraindicated.closest('li')?.getAttribute('data-severity')).toBe('contraindicated');
  expect(major.closest('li')?.getAttribute('data-severity')).toBe('major');
  expect(contraindicated.closest('li')?.className).toContain('border-destructive');
  expect(major.closest('li')?.className).toContain('border-orange-500');

  // Sorted most severe first.
  const pairList = screen.getByRole('list', { name: 'Interaction pairs' });
  expect(Array.from(pairList.children)[0]?.getAttribute('data-severity')).toBe('contraindicated');
});

it('keeps duplicate warnings when the request fails', async () => {
  api.post.mockResolvedValue({ data: null, error: { message: 'Network unavailable' } });
  render(<MedicationListInteractionPanel />);
  addMedication('Amoxicillin');
  addMedication('Amoxicillin/Clavulanate');
  await checkList();

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText(/Shared ingredient: amoxicillin/)).toBeTruthy();
});
