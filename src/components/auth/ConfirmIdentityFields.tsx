import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTwoFactorAuth } from '@/hooks/useTwoFactorAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { IdentityProof } from '@/lib/reauth';

/**
 * The account's password and a two-factor code, asked for again before
 * something that cannot be undone.
 *
 * The server requires whatever the account actually has: one with a password
 * only never sees the code field, and one that signs in with Google and has
 * two-factor on has no password to give, so neither is marked as required.
 */
export function ConfirmIdentityFields({ id, proof, onChange }: { id: string; proof: IdentityProof; onChange: (proof: IdentityProof) => void }) {
  const ui = useUiTranslation();
  const { isEnabled, isStatusUnknown } = useTwoFactorAuth();
  const mayNeedCode = isEnabled || isStatusUnknown;
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={`${id}-password`} className="text-foreground">
          {ui(mayNeedCode ? 'Confirm your password (if you have one):' : 'Confirm your password:')}
        </Label>
        <Input
          id={`${id}-password`}
          type="password"
          autoComplete="current-password"
          value={proof.password}
          onChange={(event) => onChange({ ...proof, password: event.target.value })}
        />
      </div>
      {mayNeedCode && (
        <div className="space-y-2">
          <Label htmlFor={`${id}-code`} className="text-foreground">{ui('Authenticator code, or a backup code:')}</Label>
          <Input
            id={`${id}-code`}
            inputMode="text"
            autoComplete="one-time-code"
            value={proof.code}
            onChange={(event) => onChange({ ...proof, code: event.target.value })}
          />
        </div>
      )}
    </>
  );
}
