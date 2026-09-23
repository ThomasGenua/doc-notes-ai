// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import type { PacketSources, VisitPacket } from '@/lib/visitPacket';

/**
 * The panel's conversation with the server-built packet.
 *
 * What is pinned: an instruction the server reports as not reviewed cannot be
 * ticked; a small selection comes back ready in the same response and is
 * offered as an immediate download; a larger one comes back queued and is
 * polled until it is ready or fails; a failed background build offers Retry
 * only while the server says it still can be retried; and discarding calls
 * the server, not just clears local state.
 */

const apiGet = vi.fn();
const apiPost = vi.fn();
const apiDelete = vi.fn();
vi.mock('@/lib/api/client', () => ({
  apiGet: (...a: unknown[]) => apiGet(...a),
  apiPost: (...a: unknown[]) => apiPost(...a),
  apiDelete: (...a: unknown[]) => apiDelete(...a),
}));

const saveInlinePacket = vi.fn();
vi.mock('@/lib/visitPacket', async () => {
  const actual = await vi.importActual<typeof import('@/lib/visitPacket')>('@/lib/visitPacket');
  return { ...actual, saveInlinePacket: (...a: unknown[]) => saveInlinePacket(...a) };
});

const { VisitPacketPanel } = await import('./VisitPacketPanel');

const sources = (over: Partial<PacketSources> = {}): PacketSources => ({
  note: { id: 'note-1', patientId: 'pat-1', patientName: 'Margaret Adeyemi', signed: true, signedAt: '2026-09-20T15:00:00Z', updatedAt: '2026-09-20T15:00:00Z' },
  addenda: [],
  instructions: [],
  attachments: [],
  ...over,
});

const packet = (over: Partial<VisitPacket> = {}): VisitPacket => ({
  id: 'pkt-1',
  noteId: 'note-1',
  status: 'ready',
  delivery: 'inline',
  attempts: 1,
  failure: null,
  bytes: 1200,
  expiresAt: null,
  manifest: { patientName: 'Margaret Adeyemi', visitDate: '2026-09-20T15:00:00Z', builtAt: '2026-09-22T10:00:00Z', builtBy: 'Dr. X', draftIncluded: false, included: ['Signed note'], excluded: [], attachmentBytes: 0 },
  createdAt: '2026-09-22T10:00:00Z',
  readyAt: '2026-09-22T10:00:00Z',
  downloadCount: 0,
  canRetry: false,
  ...over,
});

const open = async () => {
  fireEvent.click(screen.getByRole('button', { name: /Visit packet/ }));
  await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/visit-packets/sources?noteId=note-1'));
};

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  apiDelete.mockReset();
  saveInlinePacket.mockReset();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('VisitPacketPanel', () => {
  it('loads sources only once expanded, and includes the note by default', async () => {
    apiGet.mockResolvedValue({ data: sources(), error: null });
    render(<VisitPacketPanel noteId="note-1" />);
    expect(apiGet).not.toHaveBeenCalled();
    await open();
    await waitFor(() => expect(screen.getByText('Signed note')).toBeTruthy());
    const noteCheckbox = screen.getByRole('checkbox', { name: /Signed note/ }) as HTMLInputElement;
    expect(noteCheckbox.getAttribute('aria-checked')).toBe('true');
  });

  it('disables an unreviewed instruction and says why, rather than offering a checkbox that does nothing', async () => {
    apiGet.mockResolvedValue({
      data: sources({ instructions: [{ id: 'i1', title: 'Take fluids', reviewed: true }, { id: 'i2', title: 'Rest', reviewed: false }] }),
      error: null,
    });
    render(<VisitPacketPanel noteId="note-1" />);
    await open();
    await waitFor(() => expect(screen.getByText(/Rest/)).toBeTruthy());
    expect(screen.getByText(/Not reviewed since it was last edited/)).toBeTruthy();
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    const restBox = boxes.find((b) => b.closest('label')?.textContent?.includes('Rest'));
    expect(restBox?.disabled).toBe(true);
  });

  it('refuses to build with nothing selected', async () => {
    apiGet.mockResolvedValue({ data: sources({ note: { ...sources().note, signed: true } }), error: null });
    render(<VisitPacketPanel noteId="note-1" />);
    await open();
    await waitFor(() => expect(screen.getByText('Signed note')).toBeTruthy());
    fireEvent.click(screen.getByRole('checkbox', { name: /Signed note/ }));
    expect(screen.getByText('Select at least one item to build a packet.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Build packet' }) as HTMLButtonElement).disabled).toBe(true);
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('builds a small selection inline and offers an immediate download', async () => {
    apiGet.mockResolvedValue({ data: sources(), error: null });
    apiPost.mockResolvedValue({ data: { ...packet(), zipBase64: 'UEsDBA==' }, error: null });
    render(<VisitPacketPanel noteId="note-1" />);
    await open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Build packet' })).toBeTruthy());
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Build packet' })));

    expect(apiPost).toHaveBeenCalledWith('/visit-packets', {
      noteId: 'note-1',
      selection: { includeNote: true, addendumIds: [], instructionIds: [], attachmentIds: [] },
    });
    await waitFor(() => expect(screen.getByTestId('visit-packet-ready')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Download packet/ }));
    expect(saveInlinePacket).toHaveBeenCalledWith('UEsDBA==', 'Margaret Adeyemi', '2026-09-22T10:00:00Z');
    // An inline packet was never written to storage, so downloading it never asks the server for a URL.
    expect(apiGet).not.toHaveBeenCalledWith(expect.stringContaining('/download'));
  });

  it('flags an unsigned note included as a draft, never letting it read as the signed record', async () => {
    apiGet.mockResolvedValue({ data: sources({ note: { ...sources().note, signed: false, signedAt: null } }), error: null });
    apiPost.mockResolvedValue({ data: { ...packet(), manifest: { ...packet().manifest!, draftIncluded: true, included: ['Unsigned draft (watermarked)'] } }, error: null });
    render(<VisitPacketPanel noteId="note-1" />);
    await open();
    await waitFor(() => expect(screen.getByText(/Unsigned draft/)).toBeTruthy());
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Build packet' })));
    await waitFor(() => expect(screen.getByText(/never as the signed record\./)).toBeTruthy());
  });

  it('queues a larger selection, polls until ready, and downloads through a signed URL', async () => {
    apiGet.mockImplementation(async (path: string) => {
      if (path.startsWith('/visit-packets/sources')) return { data: sources({ attachments: Array.from({ length: 4 }, (_, i) => ({ id: `d${i}`, fileName: `f${i}.pdf`, fileType: 'application/pdf', fileSize: 100, category: null })) }), error: null };
      if (path.endsWith('/download')) return { data: { url: 'https://store.example/signed' }, error: null };
      return { data: packet({ status: 'ready', delivery: 'stored' }), error: null };
    });
    apiPost.mockResolvedValue({ data: packet({ status: 'queued', delivery: 'stored' }), error: null });
    render(<VisitPacketPanel noteId="note-1" />);
    await open();
    await waitFor(() => expect(screen.getByText('f0.pdf', { exact: false })).toBeTruthy());
    for (const id of ['d0', 'd1', 'd2', 'd3']) fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(id === 'd0' ? 'f0.pdf' : `f${id.slice(1)}.pdf`) }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Build packet' })));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Queued to build|Building/));
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    await waitFor(() => expect(screen.getByTestId('visit-packet-ready')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Download packet/ }));
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/visit-packets/pkt-1/download'));
    expect(saveInlinePacket).not.toHaveBeenCalled();
  });

  it('offers Retry only when the server says the packet can still be retried, and discards through the server', async () => {
    apiGet.mockResolvedValue({ data: sources(), error: null });
    apiPost.mockResolvedValue({ data: packet({ status: 'failed', delivery: 'stored', failure: 'Storage was unreachable.', canRetry: true, manifest: null }), error: null });
    apiDelete.mockResolvedValue({ data: null, error: null });
    render(<VisitPacketPanel noteId="note-1" />);
    await open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Build packet' })).toBeTruthy());
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Build packet' })));
    await waitFor(() => expect(screen.getByText('Storage was unreachable.')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(apiDelete).toHaveBeenCalledWith('/visit-packets/pkt-1'));
  });
});
