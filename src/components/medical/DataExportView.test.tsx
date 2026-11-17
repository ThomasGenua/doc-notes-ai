// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DataExportView } from './DataExportView';
const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'synthetic-physician' } }) }));
vi.mock('@/lib/api/client', () => ({ api: { from: () => ({ select: () => ({ eq: query }) }) } }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
describe('bulk clinical note export review', () => {
  it.each([false, true])('gates an AI note unless signed=%s', async signed => {
    query.mockResolvedValue({ data: [{ ai_draft: 'Synthetic draft', status: signed ? 'approved' : 'soap_pending' }], error: null });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    URL.createObjectURL = vi.fn(() => 'blob:synthetic'); URL.revokeObjectURL = vi.fn();
    render(<DataExportView />);
    fireEvent.click(screen.getByText('Clinical Notes'));
    fireEvent.click(screen.getByRole('button', { name: /Export 1 Data Type/i }));
    if (signed) {
      await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
      expect(confirm).not.toHaveBeenCalled();
    } else {
      await waitFor(() => expect(confirm).toHaveBeenCalledWith('I have reviewed this AI draft for accuracy'));
      expect(download).not.toHaveBeenCalled();
    }
  });
});
