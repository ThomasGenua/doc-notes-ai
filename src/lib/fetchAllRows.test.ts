import { describe, expect, it } from 'vitest';
import { fetchAllRows, type PageResult } from './fetchAllRows';

/** A table of `total` rows served the way the API serves it: at most `cap` per request. */
function table(total: number, cap = 1000) {
  const calls: Array<[number, number]> = [];
  const page = async (from: number, to: number): Promise<PageResult<number>> => {
    calls.push([from, to]);
    const end = Math.min(to, from + cap - 1, total - 1);
    return { data: from > end ? [] : Array.from({ length: end - from + 1 }, (_, i) => from + i), error: null };
  };
  return { page, calls };
}

describe('fetchAllRows', () => {
  it('returns every row of a table larger than the server’s 1,000-row cap', async () => {
    const { page, calls } = table(2350);
    const result = await fetchAllRows(page);
    expect(result.error).toBeNull();
    expect(result.data).toHaveLength(2350);
    expect(result.data![0]).toBe(0);
    expect(result.data![2349]).toBe(2349);
    expect(new Set(result.data).size).toBe(2350);
    expect(calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it('stops after the short page rather than asking for another', async () => {
    const { page, calls } = table(40);
    expect((await fetchAllRows(page)).data).toHaveLength(40);
    expect(calls).toHaveLength(1);
  });

  it('asks once more after an exactly-full page, and accepts the empty answer', async () => {
    const { page, calls } = table(2000);
    expect((await fetchAllRows(page)).data).toHaveLength(2000);
    expect(calls).toHaveLength(3);
  });

  it('handles an empty table', async () => {
    const result = await fetchAllRows(table(0).page);
    expect(result).toEqual({ data: [], error: null, truncated: false });
  });

  it('reports an error, with no rows, when any page fails', async () => {
    let n = 0;
    const result = await fetchAllRows<number>(async () => {
      n++;
      return n === 2 ? { data: null, error: { message: 'connection reset' } } : { data: new Array(1000).fill(1), error: null };
    });
    expect(result.data).toBeNull();
    expect(result.error).toEqual({ message: 'connection reset' });
  });

  it('turns a thrown request into an error result', async () => {
    const result = await fetchAllRows<number>(async () => {
      throw new Error('offline');
    });
    expect(result.data).toBeNull();
    expect(result.error?.message).toBe('offline');
  });

  it('says so when a cap stops it short', async () => {
    const result = await fetchAllRows(table(10_000).page, { maxRows: 3000 });
    expect(result.data).toHaveLength(3000);
    expect(result.truncated).toBe(true);
  });

  it('pages by a caller-chosen size', async () => {
    const { page, calls } = table(25);
    const result = await fetchAllRows(page, { pageSize: 10 });
    expect(result.data).toHaveLength(25);
    expect(calls).toEqual([[0, 9], [10, 19], [20, 29]]);
  });
});
