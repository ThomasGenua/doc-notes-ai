import { describe, expect, it } from 'vitest';
import { MAX_RECONNECT_ATTEMPTS, mayRetry, reconnectDelay, reconnectSequence } from './reconnect';

describe('bounded reconnect backoff', () => {
  it('follows 1s, 2s, 4s, 8s and a final 8s attempt', () => {
    expect(reconnectSequence(() => 0)).toEqual([1000, 2000, 4000, 8000, 8000]);
    expect(MAX_RECONNECT_ATTEMPTS).toBe(5);
    expect(mayRetry(4)).toBe(true);
    expect(mayRetry(5)).toBe(false);
  });

  it('adds bounded jitter without changing the ordering', () => {
    const zero = reconnectSequence(() => 0);
    const high = reconnectSequence(() => 1);
    for (let i = 0; i < zero.length; i++) {
      expect(high[i]!).toBeGreaterThanOrEqual(zero[i]!);
      expect(high[i]!).toBeLessThanOrEqual(zero[i]! + 250);
    }
    expect(reconnectDelay(0, () => 0.5)).toBe(1125);
  });

  it('refuses a negative attempt rather than scheduling a timer from nonsense', () => {
    expect(() => reconnectDelay(-1)).toThrow();
  });
});
