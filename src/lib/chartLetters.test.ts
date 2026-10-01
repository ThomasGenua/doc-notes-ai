import { describe, expect, it, vi, beforeEach } from 'vitest';
const api = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiPost: api }));
import { letterSnapshotSaver } from './chartLetters';
beforeEach(() => api.mockReset());
describe('snapshot saves', () => {
  const snapshot = { patientId: 'patient', kind: 'work_note' as const, title: 'Note', text: 'Exact text', fileName: 'note.txt', recipient: '' };
  it('retries a lost acknowledgement with the same ID and starts a new ID after an edit', async () => {
    const save = letterSnapshotSaver();
    api.mockResolvedValueOnce({ error: { message: 'Offline' }, data: null });
    await expect(save(snapshot)).rejects.toThrow('Offline');
    api.mockImplementation(async (_url, body) => ({ data: { ...body }, error: null }));
    await save(snapshot); await save(snapshot);
    expect(api).toHaveBeenCalledTimes(2);
    expect(api.mock.calls[0][1].id).toBe(api.mock.calls[1][1].id);
    await save({ ...snapshot, text: 'Edited' });
    expect(api.mock.calls[2][1].id).not.toBe(api.mock.calls[1][1].id);
  });
  it('deduplicates simultaneous requests but isolates another chart', async () => {
    api.mockImplementation(async (_url, body) => ({ data: body, error: null }));
    const save = letterSnapshotSaver();
    await Promise.all([save(snapshot), save(snapshot)]);
    expect(api).toHaveBeenCalledTimes(1);
    await save({ ...snapshot, patientId: 'other' });
    expect(api).toHaveBeenCalledTimes(2);
  });
});
