// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const report = vi.fn();
const toast = vi.fn();
let demo = false;
vi.mock('@/lib/problemReports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/problemReports')>()),
  reportProblem: (...args: unknown[]) => report(...args),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'phys-1' } }) }));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => ({ isDemoMode: demo }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

beforeEach(() => {
  report.mockReset();
  toast.mockReset();
  demo = false;
  report.mockResolvedValue({ error: null });
});
afterEach(() => cleanup());

const { ReportProblemButton } = await import('./ReportProblemButton');

function open(props: Partial<React.ComponentProps<typeof ReportProblemButton>> = {}) {
  render(<ReportProblemButton screen="note" noteId="note-1" {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
}

describe('ReportProblemButton', () => {
  it('sends nothing until a kind is chosen, then sends the kind, screen and note', async () => {
    open();
    const send = screen.getByRole('button', { name: 'Send report' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    // No text box to put patient details in.
    expect(screen.queryByRole('textbox')).toBeNull();

    fireEvent.click(screen.getByLabelText('The draft says something that was not said'));
    fireEvent.click(send);
    await waitFor(() => expect(report).toHaveBeenCalledWith('phys-1', {
      kind: 'draft_invented', screen: 'note', noteId: 'note-1', sessionId: null,
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Problem reported' }));
  });

  it('keeps the dialog and the choice when the report was not recorded, and says why', async () => {
    report.mockResolvedValue({ error: 'network down' });
    open({ screen: 'scribe', noteId: null, sessionId: 'session-1' });
    expect(screen.getByText(/Only the kind of problem and this screen are sent/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('It worked, but too slowly to use between patients'));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'The report was not sent: network down');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(toast).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith('phys-1', { kind: 'too_slow', screen: 'scribe', noteId: null, sessionId: 'session-1' });
    // One click to try again: the kind is still selected.
    expect((screen.getByRole('button', { name: 'Send report' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('is not offered in demo mode', () => {
    demo = true;
    render(<ReportProblemButton screen="note" noteId="note-1" />);
    expect(screen.queryByRole('button', { name: 'Report a problem' })).toBeNull();
  });
});
