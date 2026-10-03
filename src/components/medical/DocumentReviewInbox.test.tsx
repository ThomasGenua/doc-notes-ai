// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ user: { id: 'doctor-a' } as { id: string } | null, load: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('@/lib/documentReviewQueue', () => ({ loadDocumentQueue: state.load }));
vi.mock('./DocumentTextReviewDialog', () => ({ DocumentTextReviewDialog: ({ patientId, documentId }: { patientId: string; documentId: string }) =>
  <p role="dialog">{patientId}:{documentId}</p> }));
import { DocumentReviewInbox } from './DocumentReviewInbox';
const page = { items: [{ id: 'doc-1', patientId: 'chart-1', patientName: 'Synthetic Patient', fileName: 'test.pdf', state: 'approved',
  reviewId: 'review-1', sourceStatus: 'unchecked', archived: false, abandoned: false }], nextCursor: { id: 'doc-1', uploadedAt: '2026-01-01T00:00:00.000Z' } };
beforeEach(() => { state.user = { id: 'doctor-a' }; state.load.mockReset().mockResolvedValue({ data: page }); });
afterEach(cleanup);
const open = () => { const details = screen.getByText('Document review inbox').parentElement as HTMLDetailsElement; details.open = true; fireEvent(details, new Event('toggle')); };
describe('document queue without implicit approval', () => {
  it('loads only when opened, exposes unchecked approval, and checks sources only on request', async () => {
    render(<DocumentReviewInbox />); expect(state.load).not.toHaveBeenCalled(); open();
    await screen.findByText('Synthetic Patient — test.pdf'); expect(state.load).toHaveBeenCalledWith('all', null, false);
    expect(screen.getByText(/Original not checked yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check originals on this page' }));
    await waitFor(() => expect(state.load).toHaveBeenCalledWith('all', null, true));
    await screen.findByText('Synthetic Patient — test.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Review next document' }));
    expect(screen.getByRole('dialog').textContent).toBe('chart-1:doc-1');
  });
  it('resets the cursor when a filter changes and shows failure instead of an all-clear', async () => {
    render(<DocumentReviewInbox />); open(); await screen.findByText('Synthetic Patient — test.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(state.load).toHaveBeenCalledWith('all', page.nextCursor, false));
    await screen.findByText('Synthetic Patient — test.pdf');
    state.load.mockResolvedValueOnce({ error: { message: 'unavailable' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Document review status' }), { target: { value: 'draft' } });
    await waitFor(() => expect(state.load).toHaveBeenCalledWith('draft', null, false));
    await screen.findByRole('alert'); expect(screen.queryByText(/No documents/)).toBeNull();
  });
  it('discards a late previous-account response and hides its pending review action', async () => {
    let finish!: (result: unknown) => void;
    state.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<DocumentReviewInbox />); open(); await waitFor(() => expect(state.load).toHaveBeenCalled());
    state.load.mockResolvedValue({ data: { items: [], nextCursor: null } });
    state.user = { id: 'doctor-b' }; view.rerender(<DocumentReviewInbox />); finish({ data: page });
    await waitFor(() => expect(screen.queryByText('Synthetic Patient — test.pdf')).toBeNull());
    expect((screen.getByRole('button', { name: 'Review next document', hidden: true }) as HTMLButtonElement).disabled).toBe(true);
  });
});
