import { describe, it, expect, vi } from 'vitest';
import { DesktopRecoveryWriter, orderedRecovery, recoveryPcm, type DesktopBridge, type RecoverySegment } from './desktop';
const patientId = '22222222-2222-4222-8222-222222222222';
describe('desktop recovery ordering', () => {
  it('splits bounded segments and retries exactly the same encrypted-vault identities', async () => {
    const puts: Parameters<DesktopBridge['putRecovery']>[0][] = []; let fail = true;
    const bridge = { putRecovery: vi.fn(async (input: Parameters<DesktopBridge['putRecovery']>[0]) => {
      puts.push(input); if (input.sequence === 1 && fail) throw Error('storage failure'); return { id: input.id, expiresAt: 1 };
    }) } as unknown as DesktopBridge;
    const writer = new DesktopRecoveryWriter('11111111-1111-4111-8111-111111111111', patientId, bridge, '44444444-4444-4444-8444-444444444444', null);
    const chunks = [new Int16Array(16000 * 61).fill(-1234)];
    await expect(writer.write(chunks)).rejects.toThrow(); fail = false; await writer.write(chunks);
    expect(puts.map(x => x.sequence)).toEqual([0, 1, 0, 1]);
    expect(puts[0].id).toBe(puts[2].id); expect(puts[1].id).toBe(puts[3].id);
    expect(puts[0].durationSeconds).toBe(60); expect(puts[1].durationSeconds).toBe(1);
    expect(recoveryPcm(puts[0].bytes)[0]).toBe(-1234);
    await writer.write([new Int16Array(16000)]); expect(puts[4].sequence).toBe(2);
    expect(puts.every(x => x.patientId === patientId && x.recordingId === writer.recordingId)).toBe(true);
  });
  it('rejects gaps, duplicate sequence numbers, mixed recordings and wrong patients', () => {
    const row = { patientId, recordingId: 'recording', sequence: 0 } as RecoverySegment;
    const tail = { ...row, sequence: 1 };
    expect(orderedRecovery([tail, row], patientId)).toEqual([row, tail]);
    for (const rows of [[], [tail], [row, row], [row, { ...tail, patientId: 'wrong' }], [row, { ...tail, recordingId: 'other' }]]) {
      expect(() => orderedRecovery(rows, patientId)).toThrow();
    }
    expect(() => recoveryPcm(new Uint8Array(1))).toThrow();
  });
});
