/**
 * What a two-factor code field accepts: the six digits an authenticator app
 * shows, or one of the account's backup codes (XXXX-XXXX, see
 * server/src/auth/totp.ts). The server normalises a backup code the same way
 * whatever the case or separator, so this only strips what cannot be part of
 * one and caps the length.
 */
export function cleanTwoFactorCode(raw: string, backup: boolean): string {
  return backup
    ? raw.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 9)
    : raw.replace(/\D/g, '').slice(0, 6);
}

/** Whether a cleaned code is long enough to be worth sending. */
export function twoFactorCodeComplete(code: string, backup: boolean): boolean {
  return backup ? code.replace(/-/g, '').length === 8 : /^\d{6}$/.test(code);
}
