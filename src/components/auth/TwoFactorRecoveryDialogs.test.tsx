// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * Turning two-factor off, and replacing the backup codes, with a backup code.
 *
 * Both dialogs demanded six digits from the authenticator and stripped
 * anything else from the field, so the clinician who had lost the phone —
 * the one person who most needs either action — could do neither.
 */

const h = vi.hoisted(() => ({
  disable: vi.fn(),
  regenerateBackupCodes: vi.fn(),
}));
vi.mock('@/hooks/useTwoFactorAuth', () => ({
  useTwoFactorAuth: () => ({ disable: h.disable, regenerateBackupCodes: h.regenerateBackupCodes, isProcessing: false }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { DisableTwoFactorDialog } from './DisableTwoFactorDialog';
import { RegenerateBackupCodesDialog } from './RegenerateBackupCodesDialog';

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

function enterBackupCode(code: string) {
  fireEvent.click(screen.getByRole('button', { name: "Can't access your authenticator? Use a backup code" }));
  fireEvent.change(screen.getByLabelText('Enter one of your backup codes to confirm'), { target: { value: code } });
}

describe('two-factor recovery dialogs', () => {
  it('turns two-factor off with a backup code', async () => {
    h.disable.mockResolvedValue({ success: true });
    const onOpenChange = vi.fn();
    render(<DisableTwoFactorDialog open onOpenChange={onOpenChange} />);

    enterBackupCode('abcd-ef01');
    fireEvent.click(screen.getByRole('button', { name: 'Disable 2FA' }));

    await waitFor(() => expect(h.disable).toHaveBeenCalledWith('ABCD-EF01'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('says a rejected code is invalid, in the catalog wording', async () => {
    h.disable.mockResolvedValue({ success: false, error: 'Invalid verification code', code: 'invalid_code' });
    render(<DisableTwoFactorDialog open onOpenChange={() => {}} />);

    enterBackupCode('abcd-ef01');
    fireEvent.click(screen.getByRole('button', { name: 'Disable 2FA' }));

    expect(await screen.findByText('Invalid verification code')).toBeTruthy();
  });

  it('replaces the backup codes when given one of them', async () => {
    h.regenerateBackupCodes.mockResolvedValue({ success: true, backupCodes: ['AAAA-BBBB'] });
    render(<RegenerateBackupCodesDialog open onOpenChange={() => {}} />);

    enterBackupCode('1234 5678');
    fireEvent.click(screen.getByRole('button', { name: 'Generate new codes' }));

    await waitFor(() => expect(h.regenerateBackupCodes).toHaveBeenCalledWith('12345678'));
    expect(await screen.findByText('AAAA-BBBB')).toBeTruthy();
  });

  it('does not describe two-factor as a HIPAA matter', () => {
    render(<DisableTwoFactorDialog open onOpenChange={() => {}} />);
    expect(document.body.textContent).not.toMatch(/HIPAA/);
  });
});
