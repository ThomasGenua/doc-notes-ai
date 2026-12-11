// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api/client';
import { CodeLookupView } from './CodeLookupView';
import { AICodingSuggestionsWidget } from './AICodingSuggestionsWidget';

vi.mock('@/lib/api/client', () => ({
  api: { functions: { invoke: vi.fn(async () => ({ data: {
    ohip_diagnostic_codes: [{ code: '002', description: 'Typhoid and paratyphoid fevers' }],
    ohip_fee_codes: [{ code: 'A007', description: 'Intermediate assessment or well baby care' }],
  }, error: null })) } },
}));
afterEach(cleanup);

describe('Ontario clinical coding', () => {
  it('searches official diagnostic descriptors by text and preserves leading zeros', () => {
    render(<CodeLookupView />);
    expect(screen.getByRole('tab', { name: 'OHIP diagnostic codes' })).toBeTruthy();
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'paratyphoid' } });
    expect(screen.getByText('002')).toBeTruthy();
    fireEvent.change(input, { target: { value: 'no-such-diagnostic-code' } });
    expect(screen.getByText('0 matching entries')).toBeTruthy();
    expect(screen.queryByText('002')).toBeNull();
  });
  it('shows fee descriptors, the Ministry source page and the applicability rules', () => {
    render(<CodeLookupView feeOnly />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'a007' } });
    expect(screen.getByText(/intermediate assessment or well baby care/i)).toBeTruthy();
    expect(screen.getAllByRole('link')[0].getAttribute('href')).toMatch(/ontario\.ca\/files\/.+#page=\d+/);
    expect(screen.getByText(/specialty, setting and time rules/)).toBeTruthy();
  });
  it('labels both kinds of AI suggestions for physician confirmation', async () => {
    render(<AICodingSuggestionsWidget noteText="Synthetic note" chiefComplaint="Synthetic" />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest OHIP diagnostic and fee codes' }));
    expect(await screen.findByText('Suggested OHIP diagnostic codes')).toBeTruthy();
    expect(screen.getByText('Suggested OHIP physician fee codes')).toBeTruthy();
    expect(screen.getByText(/physician must confirm each suggestion/i)).toBeTruthy();
    const setting = screen.getByRole('combobox', { name: 'Setting' }) as HTMLSelectElement;
    expect(setting.value).toBe('office');
    fireEvent.change(setting, { target: { value: 'inpatient' } });
    expect(screen.queryByText('A007')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Suggest OHIP diagnostic and fee codes' }));
    expect(await screen.findByText('Suggested OHIP physician fee codes')).toBeTruthy();
    expect(api.functions.invoke).toHaveBeenLastCalledWith('ai-coding-suggestions', {
      body: expect.objectContaining({ setting: 'inpatient' }),
    });
  });
});
