import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { cleanTwoFactorCode } from '@/lib/twoFactorCode';

/** A format, the same in every language. */
const BACKUP_CODE_PLACEHOLDER = 'XXXX-XXXX';

interface TwoFactorCodeFieldProps {
  id: string;
  value: string;
  onChange: (code: string) => void;
  /** Whether the field is taking a backup code rather than an authenticator code. */
  backup: boolean;
  onBackupChange: (backup: boolean) => void;
  error?: string;
}

/**
 * The confirmation code for changing two-factor settings: an authenticator
 * code, or — for the clinician who no longer has the phone — a backup code.
 *
 * Both dialogs that use it asked for six digits and nothing else, which left
 * the clinician who most needed to turn two-factor off, or to get new backup
 * codes, with no way to do either.
 */
export function TwoFactorCodeField({ id, value, onChange, backup, onBackupChange, error }: TwoFactorCodeFieldProps) {
  const ui = useUiTranslation();
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {ui(backup ? 'Enter one of your backup codes to confirm' : 'Enter your current 2FA code to confirm')}
      </Label>
      <Input
        id={id}
        type="text"
        inputMode={backup ? 'text' : 'numeric'}
        autoComplete="one-time-code"
        maxLength={backup ? 9 : 6}
        placeholder={backup ? BACKUP_CODE_PLACEHOLDER : '000000'}
        value={value}
        onChange={(e) => onChange(cleanTwoFactorCode(e.target.value, backup))}
        className={`text-center text-xl tracking-widest font-mono ${error ? 'border-destructive' : ''}`}
      />
      {error && <p className="text-sm text-destructive">{error}</p>}
      <button
        type="button"
        onClick={() => onBackupChange(!backup)}
        className="text-sm text-primary hover:underline"
      >
        {ui(backup ? 'Use authenticator app instead' : "Can't access your authenticator? Use a backup code")}
      </button>
    </div>
  );
}
