// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), toast: vi.fn() }));

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: mocks.invoke } } }));

import { AIInsightsPanel } from './AIInsightsPanel';

beforeEach(() => { mocks.invoke.mockReset(); mocks.toast.mockReset(); });
afterEach(cleanup);

describe('AI insights failing', () => {
  it('shows the reason the server gave, not a generic failure', async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: { message: 'Clinical-decision AI functions are turned off for this clinic.', status: 403 } });
    render(<AIInsightsPanel patient={{ name: 'Ada Okoye' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Insights' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Failed to load insights', description: 'Clinical-decision AI functions are turned off for this clinic.', variant: 'destructive' }),
    );
  });

  it('falls back to the generic line only when the error has no message', async () => {
    mocks.invoke.mockRejectedValue(new Error(''));
    render(<AIInsightsPanel patient={{ name: 'Ada Okoye' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Insights' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Could not generate AI recommendations.' }));
  });
});
