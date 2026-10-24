// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const fetchAiBoundary = vi.fn();
vi.mock('@/lib/api/client', () => ({ fetchAiBoundary: () => fetchAiBoundary() }));

const { useAiClinicalFunctions, resetAiClinicalFunctions } = await import('./useAiClinicalFunctions');

const boundary = (clinicalFunctionsEnabled: boolean) => ({ data: { clinicalFunctionsEnabled }, error: null });

beforeEach(() => {
  fetchAiBoundary.mockReset();
  resetAiClinicalFunctions();
});

describe('useAiClinicalFunctions', () => {
  it('is unknown until the server answers', async () => {
    fetchAiBoundary.mockResolvedValue(boundary(true));
    const { result } = renderHook(() => useAiClinicalFunctions());
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('is false when the deployment keeps clinical-decision functions off', async () => {
    fetchAiBoundary.mockResolvedValue(boundary(false));
    const { result } = renderHook(() => useAiClinicalFunctions());
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('stays unknown, not true, when the server cannot say', async () => {
    fetchAiBoundary.mockResolvedValue({ data: null, error: { message: 'down' } });
    const { result } = renderHook(() => useAiClinicalFunctions());
    await waitFor(() => expect(fetchAiBoundary).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current).toBeNull();
  });

  it('asks once however many components use it', async () => {
    fetchAiBoundary.mockResolvedValue(boundary(true));
    const a = renderHook(() => useAiClinicalFunctions());
    const b = renderHook(() => useAiClinicalFunctions());
    await waitFor(() => expect(a.result.current).toBe(true));
    await waitFor(() => expect(b.result.current).toBe(true));
    expect(fetchAiBoundary).toHaveBeenCalledTimes(1);
  });
});
