// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { OhipFeeReview } from './OhipFeeReview';

const { run, post, enabled } = vi.hoisted(() => ({ run: vi.fn(), post: vi.fn(), enabled: vi.fn() }));
vi.mock('@/lib/connectedWorkflows', () => ({
  useWorkflowClient: () => ({ run, busy: false, error: '', setError: vi.fn() }),
}));
vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  apiPost: post,
}));
vi.mock('@/hooks/useAiClinicalFunctions', () => ({ useAiClinicalFunctions: enabled }));
vi.mock('@/hooks/useUiTranslation', () => ({ useUiTranslation: () => (message: string) => message }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const input = { noteId: 'note', stamp: 'current', selected: ['A001A'] };
const match = {
  code: 'K001A',
  description: 'Test premium',
  unitCents: 100,
  quote: 'Service performed',
  requirements: ['Check duration'],
};
async function setup(ai: boolean) {
  const add = vi.fn();
  enabled.mockReturnValue(ai);
  run.mockResolvedValue({ matches: [match], fingerprint: 'saved' });
  render(<OhipFeeReview {...input} add={add} />);
  fireEvent.click(screen.getByText('Find documented services'));
  await screen.findByText('Service performed');
  expect(run).toHaveBeenCalledWith('ohip/suggestions', input);
  expect(add).not.toHaveBeenCalled();
  return add;
}
it('shows the quoted service with AI disabled and requires an explicit add', async () => {
  const add = await setup(false);
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByText(/Add reviewed service/));
  expect(add).toHaveBeenCalledWith('K001A', 100);
  expect(post).not.toHaveBeenCalled();
});
it('requires consent and passes only review identifiers and selected codes to AI', async () => {
  const add = await setup(true);
  post.mockResolvedValue({ data: { matches: [] } });
  const button = screen.getByText('Check matches with AI');
  fireEvent.click(button);
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button);
  await screen.findByText('Filtered by AI');
  expect(post).toHaveBeenCalledWith('/ai/ohip-fee-review', {
    ...input,
    aiConsent: true,
    fingerprint: 'saved',
  });
  expect(screen.queryByText('Service performed')).toBeNull();
  expect(add).not.toHaveBeenCalled();
});
