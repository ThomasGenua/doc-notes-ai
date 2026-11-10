// @vitest-environment jsdom
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '@/hooks/useLanguage';
import { uiMessage } from '@/lib/uiMessages';

const { invoke, toast } = vi.hoisted(() => ({ invoke: vi.fn(), toast: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke } } }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
import { WriteFromVisitCard } from './WriteFromVisitCard';

const render = (element: ReactElement) => rtlRender(element, { wrapper: LanguageProvider });
const NOTE = 'Assessment: Acute low back strain.\nPlan: Rest, naproxen 500 mg twice daily for 5 days.';
const props = { patientId: 'pat-1', note: NOTE, transcript: 'Patient: it started Monday.', noteLanguage: 'en', signed: true };
const writeText = vi.fn(async () => undefined);
const ask = (text: string) => fireEvent.change(screen.getByLabelText('What should it write?'), { target: { value: text } });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  invoke.mockResolvedValue({ data: { content: 'To whom it may concern,\n\n*** was seen today and should rest until ***.\n' }, error: null });
});
afterEach(cleanup);

describe('write from this visit', () => {
  it('sends the request with the note and transcript of this visit, for this patient', async () => {
    render(<WriteFromVisitCard {...props} />);
    expect((screen.getByRole('button', { name: 'Write draft' }) as HTMLButtonElement).disabled).toBe(true);
    ask('  A note for her employer.  ');
    fireEvent.click(screen.getByRole('button', { name: 'Write draft' }));
    await screen.findByLabelText('Draft');
    expect(invoke).toHaveBeenCalledWith('write-from-visit', {
      body: { patientId: 'pat-1', request: 'A note for her employer.', note: NOTE, transcript: 'Patient: it started Monday.', noteLanguage: 'en', signed: true, aiConsent: true },
    });
  });

  it('shows a draft to read and correct, counts its blanks, and says it is saved and sent nowhere', async () => {
    render(<WriteFromVisitCard {...props} />);
    ask('A note for her employer.');
    fireEvent.click(screen.getByRole('button', { name: 'Write draft' }));
    const draft = (await screen.findByLabelText('Draft')) as HTMLTextAreaElement;
    expect(draft.value).toBe('To whom it may concern,\n\n*** was seen today and should rest until ***.');
    const status = screen.getByRole('status').textContent;
    expect(status).toContain('It is not saved in the chart and nothing is sent.');
    expect(status).toContain('Blanks (***) left to fill: 2.');

    // The clinician fills one in: the draft is theirs to edit, and the count follows.
    fireEvent.change(draft, { target: { value: 'Ms Okoye was seen today and should rest until ***.' } });
    expect(screen.getByRole('status').textContent).toContain('Blanks (***) left to fill: 1.');
    fireEvent.click(screen.getByRole('button', { name: 'Copy draft' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Ms Okoye was seen today and should rest until ***.'));
    // The only request made was the one that wrote it.
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('offers starting points that leave the request to be finished', () => {
    render(<WriteFromVisitCard {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Referral letter' }));
    expect((screen.getByLabelText('What should it write?') as HTMLTextAreaElement).value).toBe('Write a referral letter for this visit, to ');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('says the reason when it cannot write, and keeps the draft it already had', async () => {
    render(<WriteFromVisitCard {...props} />);
    ask('A note for her employer.');
    fireEvent.click(screen.getByRole('button', { name: 'Write draft' }));
    await screen.findByLabelText('Draft');
    invoke.mockResolvedValueOnce({ data: null, error: { message: 'Recorded patient consent is required.', status: 403 } });
    fireEvent.click(screen.getByRole('button', { name: 'Write again' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Recorded patient consent is required.');
    expect((screen.getByLabelText('Draft') as HTMLTextAreaElement).value).toContain('To whom it may concern');

    invoke.mockResolvedValueOnce({ data: { content: '   ' }, error: null });
    fireEvent.click(screen.getByRole('button', { name: 'Write again' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The service returned nothing to show.'));
  });

  it('is not offered for a note with no patient, and warns when the note is not signed', () => {
    render(<WriteFromVisitCard {...props} patientId={null} />);
    expect(screen.getByText('Attach this note to a patient first. A document is written about someone.')).toBeTruthy();
    expect(screen.queryByLabelText('What should it write?')).toBeNull();
    cleanup();
    render(<WriteFromVisitCard {...props} signed={false} transcript={null} />);
    expect(screen.getByText('This note is not signed yet. The draft is written from it as it stands now.')).toBeTruthy();
    ask('A summary.');
    fireEvent.click(screen.getByRole('button', { name: 'Write draft' }));
    expect(invoke.mock.calls[0]![1].body).toMatchObject({ signed: false, transcript: null });
  });

  it('can be thrown away, and is in the clinician\'s language with the starting request too', async () => {
    localStorage.setItem('gptdoc-lang', 'fr');
    render(<WriteFromVisitCard {...props} />);
    fireEvent.click(screen.getByRole('button', { name: uiMessage('fr', 'Summary for the patient') }));
    const box = screen.getByLabelText(uiMessage('fr', 'What should it write?')) as HTMLTextAreaElement;
    expect(box.value).toBe(`${uiMessage('fr', 'Write a summary of this visit for the patient, in plain language.')} `);
    fireEvent.click(screen.getByRole('button', { name: uiMessage('fr', 'Write draft') }));
    await screen.findByLabelText(uiMessage('fr', 'Draft'));
    fireEvent.click(screen.getByRole('button', { name: uiMessage('fr', 'Discard draft') }));
    expect(screen.queryByLabelText(uiMessage('fr', 'Draft'))).toBeNull();
  });
});
