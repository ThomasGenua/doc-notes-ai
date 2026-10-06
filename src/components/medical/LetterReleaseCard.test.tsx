// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
const api = vi.hoisted(() => vi.fn());
const fax = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiPost: api }));

/**
 * The half of a letter screen that is the same for every letter.
 *
 * What the screens' own tests do not pin: the letter is shown whole rather
 * than in a box that scrolls, and writing a letter brings it into view. On a
 * phone the form is a screen and a half tall and the letter starts below it;
 * before this, writing one looked like nothing had happened.
 */
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: async () => true }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('./FaxSendDialog', () => ({ FaxSendDialog: (props: Record<string, unknown>) => { fax(props); return null; } }));

const { LetterReleaseCard } = await import('./LetterReleaseCard');
const { fitRows } = await import('@/lib/letterRows');

const scrollIntoView = vi.fn();
beforeEach(() => {
  fax.mockReset();
  api.mockReset();
  api.mockImplementation(async (_url: string, body: Record<string, unknown>) => ({ data: body, error: null }));
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => cleanup());

function card(props: Partial<React.ComponentProps<typeof LetterReleaseCard>> = {}) {
  return (
    <LetterReleaseCard
      document={{ text: 'Dear colleague,', patientId: 'p-1', patientName: 'Margaret Adeyemi' }}
      onTextChange={() => undefined}
      auditKind="referral_letter"
      subjectLine="Letter for Margaret Adeyemi"
      fileName="x.txt"
      printTitle="Letter"
      faxSubject="s"
      faxRecipient="r"
      faxKind="referral"
      emptyTitle="No letter yet"
      emptyHint="Write one."
      {...props}
    />
  );
}

describe('fitRows', () => {
  it('counts wrapped lines, and stays within reason', () => {
    expect(fitRows('')).toBe(14);
    expect(fitRows('short')).toBe(14);
    // 40 short lines: 40 rows and one to spare.
    expect(fitRows(Array.from({ length: 40 }, () => 'x').join('\n'))).toBe(41);
    // A 620-character line wraps to ten.
    // Five lines of 620 characters wrap to ten each; the trailing empty line is one more.
    expect(fitRows(`${'x'.repeat(620)}\n`.repeat(5))).toBe(5 * 10 + 1 + 1);
    expect(fitRows('x\n'.repeat(500))).toBe(70);
  });
});

describe('LetterReleaseCard', () => {
  it('does not open another patient\'s fax dialog when an earlier snapshot save finishes late', async () => {
    let finish!: (value: unknown) => void;
    api.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const { rerender } = render(card());
    fireEvent.click(screen.getByRole('button', { name: 'Fax' }));
    rerender(card({ document: { patientId: 'p-2', patientName: 'Other patient', text: 'Other document' } }));
    finish({ data: { id: 'saved-p-1' }, error: null });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Fax' }) as HTMLButtonElement).disabled).toBe(false));
    expect(fax.mock.calls.at(-1)?.[0]).toMatchObject({ open: false, patientId: 'p-2', contentText: 'Other document' });
  });
  it('saves edited text explicitly, then saves another immutable copy after an edit', async () => {
    const { rerender } = render(card());
    fireEvent.click(screen.getByRole('button', { name: 'Save to chart' }));
    await waitFor(() => expect(screen.getByText('Exact text saved to chart')).toBeTruthy());
    expect(api.mock.calls[0][1]).toMatchObject({ patientId: 'p-1', kind: 'referral_letter', text: 'Dear colleague,' });
    rerender(card({ document: { patientId: 'p-1', patientName: 'Margaret Adeyemi', text: 'Human-edited version.' } }));
    expect(screen.getByText('Changes not saved to chart')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save to chart' }));
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    expect(api.mock.calls[1][1].id).not.toBe(api.mock.calls[0][1].id);
    expect(api.mock.calls[1][1].text).toBe('Human-edited version.');
  });

  it('refuses disclosure when the exact snapshot could not be saved, retaining local text for retry', async () => {
    const clipboard = vi.fn();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: clipboard } });
    api.mockResolvedValue({ data: null, error: { message: 'Save unavailable' } });
    render(card());
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Save unavailable'));
    expect(clipboard).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Letter text') as HTMLTextAreaElement).value).toBe('Dear colleague,');
    expect((screen.getByLabelText('Letter text') as HTMLTextAreaElement).disabled).toBe(false);
  });

  it('reprints an existing chart snapshot without another save and cannot edit it', async () => {
    const clipboard = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: clipboard } });
    render(card({ savedDocumentId: 'existing' }));
    expect((screen.getByLabelText('Letter text') as HTMLTextAreaElement).readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save to chart' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith('Dear colleague,'));
    expect(api).not.toHaveBeenCalled();
  });
  it('saves the chart copy the screen handed it, including selected documents', async () => {
    const persist = vi.fn(async () => ({ id: 'one-copy' }));
    render(card({
      persistChartCopy: persist,
      chartCopyKey: 'same-letter',
      documentsIncluded: 2,
    }));
    expect(screen.getByText('This is a draft. Read it and change anything before it leaves. The documents you selected are included in the chart copy.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save to chart' }));
    await waitFor(() => expect(screen.getByText('Exact text saved to chart')).toBeTruthy());
    expect(persist).toHaveBeenCalledTimes(1);
    expect(api).not.toHaveBeenCalled();
  });

  it('shows the empty state when nothing has been written, with no way to release anything', () => {
    render(card({ document: null }));
    expect(screen.getByText('No letter yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
    expect(screen.queryByLabelText('Letter text')).toBeNull();
  });

  it('shows the whole letter rather than a small scrolling box', () => {
    const long = Array.from({ length: 45 }, (_, i) => `Line ${i}`).join('\n');
    render(card({ document: { text: long, patientId: 'p-1', patientName: 'M' } }));
    expect((screen.getByLabelText('Letter text') as HTMLTextAreaElement).rows).toBe(46);
  });

  it('sizes the box to its content, so no line is cut off at any width', () => {
    const heights = new Map<string, number>();
    Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
      configurable: true,
      get() { return (this as HTMLTextAreaElement).value.length > 20 ? 900 : 300; },
    });
    try {
      const { rerender } = render(card({ document: { text: 'Short', patientId: 'p-1', patientName: 'M' } }));
      const box = screen.getByLabelText('Letter text') as HTMLTextAreaElement;
      heights.set('short', parseInt(box.style.height, 10));
      rerender(card({ document: { text: 'A much longer letter than before it was', patientId: 'p-1', patientName: 'M' } }));
      heights.set('long', parseInt(box.style.height, 10));
      expect([heights.get('short'), heights.get('long')]).toEqual([300, 900]);
    } finally {
      delete (HTMLTextAreaElement.prototype as unknown as Record<string, unknown>).scrollHeight;
    }
  });

  it('brings a newly written letter into view and focuses it, but not on the first render or on an edit', () => {
    const { rerender } = render(card({ writtenKey: 1 }));
    expect(scrollIntoView).not.toHaveBeenCalled();

    // Editing the text is not writing a letter.
    rerender(card({ writtenKey: 1, document: { text: 'Edited', patientId: 'p-1', patientName: 'M' } }));
    expect(scrollIntoView).not.toHaveBeenCalled();

    rerender(card({ writtenKey: 2 }));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByLabelText('Letter text'));
  });

  it('does not scroll when the key changes but there is nothing to show', () => {
    const { rerender } = render(card({ document: null, writtenKey: 1 }));
    rerender(card({ document: null, writtenKey: 2 }));
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('passes edits up', () => {
    const onTextChange = vi.fn();
    render(card({ onTextChange }));
    fireEvent.change(screen.getByLabelText('Letter text'), { target: { value: 'New text' } });
    expect(onTextChange).toHaveBeenCalledWith('New text');
  });
});
