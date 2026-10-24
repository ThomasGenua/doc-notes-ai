import { describe, expect, it, vi, beforeEach } from 'vitest';
const api = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiPost: api }));
import { letterAddressee, letterSnapshotSaver, referralFollowUpPhrases, referralSourceDay, referralSourcePhrase, workNoteAbsence, workNotePurpose, workNoteSeenDay, workNoteSourceDay, workNoteSourcePhrase } from './chartLetters';
beforeEach(() => api.mockReset());
describe('referral follow-up on the letter list', () => {
  const base = { id: 'l', kind: 'referral_letter' as const, title: 'Letter', created_at: '', content_hash: 'h' };
  it('says nothing when the letter has no referral', () => {
    expect(referralFollowUpPhrases(base)).toEqual([]);
  });
  it('keeps not-sent, receipt, arrival, and review as separate facts', () => {
    expect(referralFollowUpPhrases({ ...base, referral_id: 'r' })).toEqual(['Not sent']);
    expect(referralFollowUpPhrases({
      ...base, referral_id: 'r', referral_recipient_confirmed_at: 't', referral_report_received_at: 't',
    })).toEqual(['Not sent', 'Recipient confirmed receipt', 'Report arrived']);
    expect(referralFollowUpPhrases({
      ...base, referral_id: 'r', referral_sent_at: 't', referral_acknowledged_at: 't', referral_report_received_at: 't',
    })).toEqual(['Marked sent by hand', 'Report reviewed']);
    expect(referralFollowUpPhrases({
      ...base, referral_id: 'r', referral_sent_at: 't', referral_provider_confirmed_at: 't',
    })).toEqual(['Provider accepted the transmission']);
  });
});

describe('work note seen-on day on the letter list', () => {
  const note = { id: 'l', kind: 'work_note' as const, title: 'Note', created_at: '', content_hash: 'h' };
  it('keeps a real visit day and drops anything that is not one', () => {
    expect(workNoteSeenDay(note)).toBeNull();
    expect(workNoteSeenDay({ ...note, seen_on: '2026-09-20' })).toBe('2026-09-20');
    expect(workNoteSeenDay({ ...note, seen_on: '2026-02-30' })).toBeNull();
    expect(workNoteSeenDay({ ...note, seen_on: 'Patient asked to include this.' })).toBeNull();
    expect(workNoteSeenDay({ ...note, kind: 'referral_letter', seen_on: '2026-09-20' })).toBeNull();
  });
});

describe('addressee and purpose on the letter list', () => {
  it('names a real addressee and drops a blank one', () => {
    expect(letterAddressee({ recipient: '  Northwind Logistics  ' })).toBe('Northwind Logistics');
    expect(letterAddressee({ recipient: '   ' })).toBeNull();
    expect(letterAddressee({})).toBeNull();
  });
  it('keeps work, school, and other on a work note only', () => {
    expect(workNotePurpose({ kind: 'work_note', purpose: 'school' })).toBe('school');
    expect(workNotePurpose({ kind: 'work_note', purpose: 'other' })).toBe('other');
    expect(workNotePurpose({ kind: 'work_note', purpose: 'illness' })).toBeNull();
    expect(workNotePurpose({ kind: 'referral_letter', purpose: 'school' })).toBeNull();
  });
});

describe('work note absence on the letter list', () => {
  const note = { id: 'l', kind: 'work_note' as const, title: 'Note', created_at: '', content_hash: 'h' };
  it('keeps an ordered absence and a later return, and drops the rest', () => {
    expect(workNoteAbsence(note)).toBeNull();
    expect(workNoteAbsence({ ...note, excused_from: '2026-09-20', excused_to: '2026-09-22' })).toEqual({ from: '2026-09-20', to: '2026-09-22', returnOn: null });
    expect(workNoteAbsence({ ...note, excused_from: '2026-09-20', excused_to: '2026-09-22', return_on: '2026-09-23' })?.returnOn).toBe('2026-09-23');
    expect(workNoteAbsence({ ...note, excused_from: '2026-09-22', excused_to: '2026-09-20' })).toBeNull();
    expect(workNoteAbsence({ ...note, excused_from: '2026-09-20', excused_to: '2026-09-22', return_on: '2026-09-22' })?.returnOn).toBeNull();
    expect(workNoteAbsence({ ...note, excused_from: '2026-02-30', excused_to: '2026-03-02' })).toBeNull();
    expect(workNoteAbsence({ ...note, excused_from: 'No ladders', excused_to: '2026-09-22' })).toBeNull();
    expect(workNoteAbsence({ ...note, kind: 'referral_letter', excused_from: '2026-09-20', excused_to: '2026-09-22' })).toBeNull();
  });
});

describe('work note source on the letter list', () => {
  const note = { id: 'l', kind: 'work_note' as const, title: 'Note', created_at: '', content_hash: 'h' };
  it('names the link and not the note', () => {
    expect(workNoteSourcePhrase(note)).toEqual([]);
    expect(workNoteSourcePhrase({ ...note, source_note_id: '11111111-1111-4111-8111-111111111111' })).toEqual(['Date from a signed note']);
    expect(workNoteSourcePhrase({ ...note, source_note_id: '11111111-1111-4111-8111-111111111111' }).join(' ')).not.toContain('11111111');
  });
  it('does not use the work-note label for another kind of letter', () => {
    expect(workNoteSourcePhrase({ ...note, kind: 'referral_letter', source_note_id: '11111111-1111-4111-8111-111111111111' })).toEqual([]);
  });
  it('uses the clinic day of the source note and not its text', () => {
    const linked = { ...note, source_note_id: '11111111-1111-4111-8111-111111111111' };
    expect(workNoteSourceDay(linked)).toBeNull();
    // 02:30 UTC on 3 October 2026 is still 22:30 the evening before in Toronto.
    expect(workNoteSourceDay({ ...linked, source_note_created_at: '2026-10-03T02:30:00.000Z' })).toBe('2026-10-02');
    expect(workNoteSourceDay({ ...linked, source_note_created_at: 'Wheeze after dust' })).toBeNull();
    expect(workNoteSourceDay({ ...linked, kind: 'referral_letter', source_note_created_at: '2026-10-03T02:30:00.000Z' })).toBeNull();
  });
});

describe('referral source on the letter list', () => {
  const letter = { id: 'l', kind: 'referral_letter' as const, title: 'Letter', created_at: '', content_hash: 'h' };
  it('names the link and not the note', () => {
    expect(referralSourcePhrase(letter)).toEqual([]);
    expect(referralSourcePhrase({ ...letter, source_note_id: '11111111-1111-4111-8111-111111111111' })).toEqual(['Started from a signed note']);
    expect(referralSourcePhrase({ ...letter, source_note_id: '11111111-1111-4111-8111-111111111111' }).join(' ')).not.toContain('11111111');
    expect(referralSourcePhrase({ ...letter, kind: 'work_note', source_note_id: '11111111-1111-4111-8111-111111111111' })).toEqual([]);
  });
  it('uses the clinic day of the source note and not its text', () => {
    const linked = { ...letter, source_note_id: '11111111-1111-4111-8111-111111111111' };
    expect(referralSourceDay(linked)).toBeNull();
    expect(referralSourceDay({ ...linked, source_note_created_at: '2026-10-03T02:30:00.000Z' })).toBe('2026-10-02');
    expect(referralSourceDay({ ...linked, source_note_created_at: 'Chest tightness on exertion' })).toBeNull();
    expect(referralSourceDay({ ...linked, kind: 'work_note', source_note_created_at: '2026-10-03T02:30:00.000Z' })).toBeNull();
  });
});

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
