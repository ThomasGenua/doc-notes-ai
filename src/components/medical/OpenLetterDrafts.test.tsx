// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: mocks.post }));
import { OpenLetterDrafts } from './OpenLetterDrafts';

beforeEach(() => { mocks.post.mockReset(); });
afterEach(cleanup);

it('marks a draft started from a signed note and does not show the letter', async () => {
  mocks.post.mockResolvedValue({
    data: {
      items: [
        { id: 'a', patient_id: 'p', patient_name: 'Draft, Synthetic', kind: 'referral_letter', title: 'Linked', recipient: 'Dr. Synthetic', updated_at: '2026-10-02T15:00:00.000Z', updated_today: true, from_signed_note: true },
        { id: 'b', patient_id: 'p', patient_name: 'Draft, Synthetic', kind: 'work_note', title: 'Loose', recipient: '', updated_at: '2026-10-01T15:00:00.000Z', updated_today: false, from_signed_note: false },
      ],
    },
    error: null,
  });
  render(<OpenLetterDrafts />);
  expect(await screen.findByText(/Started from a signed note/)).toBeTruthy();
  const linked = screen.getByText(/Linked/).closest('li');
  const loose = screen.getByText(/Loose/).closest('li');
  expect(linked?.textContent).toContain('Started from a signed note');
  expect(loose?.textContent).not.toContain('Started from a signed note');
  expect(screen.queryByText('Private letter body')).toBeNull();
});
