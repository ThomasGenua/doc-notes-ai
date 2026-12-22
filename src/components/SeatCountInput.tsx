import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MAX_SEATS, seatCount } from '@/lib/seatCount';

/** Keep the typed value, including a blank. Replacing a blank with 1 turns the next 5 into 15. */
export function SeatCountInput({ id, label, value, onChange, minimum = 1, disabled }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  minimum?: 0 | 1;
  disabled?: boolean;
}) {
  const invalid = seatCount(value, minimum) === null;
  return (
    <div className="max-w-[10rem] space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" inputMode="numeric" min={minimum} max={MAX_SEATS} step={1}
        value={value} disabled={disabled} aria-invalid={invalid} aria-describedby={`${id}-range`}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => { if (minimum === 0 && value === '') onChange('0'); }} />
      <span id={`${id}-range`} className={invalid ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
        {minimum}–{MAX_SEATS}
      </span>
    </div>
  );
}
