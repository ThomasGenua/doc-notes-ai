import { describe, expect, it } from 'vitest';
import { saveInsurance, type InsuranceClient } from './patientInsurance';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A table that behaves like the real one about uuids: `id <> ''` is an error. */
function table(opts: { failInsert?: boolean; failUpdateOf?: 'row' | 'others' } = {}) {
  const log: string[] = [];
  const client = {
    from: () => ({
      insert: (values: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            log.push(`insert primary=${values.is_primary}`);
            return opts.failInsert
              ? { data: null, error: { message: 'insert failed' } }
              : { data: { id: '11111111-1111-4111-8111-111111111111' }, error: null };
          },
        }),
      }),
      update: (values: Record<string, unknown>) => ({
        // Lazy, like the real builder: nothing is sent until it is awaited or
        // narrowed further with neq().
        eq: (column: string, value: string) => ({
          then: (resolve: (value: unknown) => unknown) => {
            log.push(`update ${JSON.stringify(values)} where ${column}=${value}`);
            return resolve({ error: opts.failUpdateOf === 'row' && column === 'id' ? { message: 'update failed' } : null });
          },
          neq: async (other: string, otherValue: string) => {
            // The bug: an empty string is not a uuid, and the database says so.
            if (!UUID.test(otherValue)) return { error: { message: `invalid input syntax for type uuid: "${otherValue}"` } };
            log.push(`clear others where ${column}=${value} and ${other}<>${otherValue}`);
            return { error: opts.failUpdateOf === 'others' ? { message: 'clear failed' } : null };
          },
        }),
      }),
    }),
  } as unknown as InsuranceClient;
  return { client, log };
}

describe('saving an insurance plan', () => {
  it('saves a patient’s first plan, which used to fail on an empty uuid', async () => {
    const { client, log } = table();
    const result = await saveInsurance(client, { patientId: 'pat', editingId: null, values: { is_primary: true } });
    expect(result).toEqual({ stage: 'done', id: '11111111-1111-4111-8111-111111111111' });
    expect(log).toEqual([
      'insert primary=true',
      'clear others where patient_id=pat and id<>11111111-1111-4111-8111-111111111111',
    ]);
  });

  it('saves first, and only then clears the other primaries — excluding the saved plan', async () => {
    const { client, log } = table();
    await saveInsurance(client, { patientId: 'pat', editingId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', values: { is_primary: true } });
    expect(log[0]).toMatch(/^update \{"is_primary":true\} where id=aaaaaaaa/);
    expect(log[1]).toBe('clear others where patient_id=pat and id<>aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  });

  it('does not touch the other plans when this one is not primary', async () => {
    const { client, log } = table();
    await saveInsurance(client, { patientId: 'pat', editingId: null, values: { is_primary: false } });
    expect(log).toEqual(['insert primary=false']);
  });

  it('reports a failed save as nothing written, and clears nothing', async () => {
    const { client, log } = table({ failInsert: true });
    expect(await saveInsurance(client, { patientId: 'pat', editingId: null, values: { is_primary: true } })).toEqual({ stage: 'save' });
    expect(log).toEqual(['insert primary=true']);
  });

  it('keeps the old primary when the edit itself fails', async () => {
    const { client, log } = table({ failUpdateOf: 'row' });
    const result = await saveInsurance(client, { patientId: 'pat', editingId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', values: { is_primary: true } });
    expect(result).toEqual({ stage: 'save' });
    expect(log.some((line) => line.startsWith('clear others'))).toBe(false);
  });

  it('says the plan was saved when only clearing the other primary failed', async () => {
    const { client } = table({ failUpdateOf: 'others' });
    const result = await saveInsurance(client, { patientId: 'pat', editingId: null, values: { is_primary: true } });
    expect(result).toEqual({ stage: 'primary', id: '11111111-1111-4111-8111-111111111111' });
  });
});
