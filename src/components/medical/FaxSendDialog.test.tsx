// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The fax dialog, shared by referral letters and prescriptions.
 *
 * What it must not do is tell a clinician something went that did not. With no
 * provider set up the server ledgers the job and answers 503; the dialog says
 * nothing was sent and does not use the word "queued", because nothing ever
 * sends a queued job later.
 */
const sendFax = vi.fn();
const toast = vi.fn();
vi.mock('@/lib/fax', () => ({ sendFax: (...args: unknown[]) => sendFax(...args) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

const { FaxSendDialog } = await import('./FaxSendDialog');

beforeEach(() => {
  sendFax.mockReset();
  toast.mockReset();
});
afterEach(() => cleanup());

function open(props: Partial<React.ComponentProps<typeof FaxSendDialog>> = {}) {
  const onOpenChange = vi.fn();
  const onSent = vi.fn();
  const view = render(
    <FaxSendDialog open onOpenChange={onOpenChange} onSent={onSent} subject="Referral: A → Cardiology" contentText="Letter body" patientId="p-1" documentKind="referral" {...props} />,
  );
  return { ...view, onOpenChange, onSent };
}

describe('FaxSendDialog', () => {
  it('suggests the recipient it was given, and needs a valid number before it will send', () => {
    open({ defaultRecipientName: 'Dr. Smith' });
    expect((screen.getByLabelText('Recipient') as HTMLInputElement).value).toBe('Dr. Smith');
    const send = screen.getByRole('button', { name: 'Send fax' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Fax number'), { target: { value: '416 555' } });
    expect(screen.getByText('Enter a 10-digit number (or 11 starting with 1).')).toBeTruthy();
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Fax number'), { target: { value: '(416) 555-0142' } });
    expect(send.disabled).toBe(false);
  });

  it('sends the digits, the subject, the text and the patient it was given', async () => {
    sendFax.mockResolvedValue({ ok: true, jobId: 'job-1' });
    const { onSent, onOpenChange } = open({ defaultRecipientName: 'Dr. Smith' });
    fireEvent.change(screen.getByLabelText('Fax number'), { target: { value: '(416) 555-0142' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send fax' }));
    await waitFor(() => expect(sendFax).toHaveBeenCalledWith({
      recipientName: 'Dr. Smith', recipientFax: '4165550142', subject: 'Referral: A → Cardiology',
      contentText: 'Letter body', patientId: 'p-1', documentKind: 'referral',
    }));
    await waitFor(() => expect(onSent).toHaveBeenCalledWith('job-1'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Fax accepted by the provider' }));
  });

  it('says nothing was sent when no provider is set up, and never says queued', async () => {
    sendFax.mockResolvedValue({ ok: false, unconfigured: true, error: 'No fax provider is configured.' });
    open({ defaultRecipientName: 'Dr. Smith' });
    fireEvent.change(screen.getByLabelText('Fax number'), { target: { value: '4165550142' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send fax' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Nothing was sent. No fax provider is set up for this clinic.');
    expect(alert.textContent).not.toMatch(/queued/i);
    expect(alert.textContent).not.toContain('FAX_PROVIDER');
    expect(screen.queryByRole('button', { name: 'Send fax' })).toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });

  it('shows a failure as a failure and stays open for another try', async () => {
    sendFax.mockResolvedValue({ ok: false, error: 'Recipient number invalid' });
    const { onOpenChange } = open({ defaultRecipientName: 'Dr. Smith' });
    fireEvent.change(screen.getByLabelText('Fax number'), { target: { value: '4165550142' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send fax' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Fax failed', variant: 'destructive' })));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect((screen.getByRole('button', { name: 'Send fax' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('starts fresh each time it opens: the new recipient, no leftover number, no stale "no provider"', async () => {
    sendFax.mockResolvedValue({ ok: false, unconfigured: true });
    const { rerender } = open({ defaultRecipientName: 'Dr. Smith' });
    fireEvent.change(screen.getByLabelText('Fax number'), { target: { value: '4165550142' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send fax' }));
    await screen.findByRole('alert');

    const props = { onOpenChange: vi.fn(), subject: 's', contentText: 'c', patientId: 'p-2', documentKind: 'referral' as const };
    rerender(<FaxSendDialog {...props} open={false} defaultRecipientName="Cardiology" />);
    rerender(<FaxSendDialog {...props} open defaultRecipientName="Cardiology" />);
    expect((screen.getByLabelText('Recipient') as HTMLInputElement).value).toBe('Cardiology');
    expect((screen.getByLabelText('Fax number') as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
