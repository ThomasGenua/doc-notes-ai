import { Checkbox } from '@/components/ui/checkbox';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Label } from '@/components/ui/label';

interface RememberMeCheckboxProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

export function RememberMeCheckbox({ checked, onCheckedChange }: RememberMeCheckboxProps) {
  const ui = useUiTranslation();
  return (
    <div className="flex items-center space-x-2">
      <Checkbox
        id="remember"
        checked={checked}
        onCheckedChange={(checked) => onCheckedChange(checked === true)}
      />
      <Label htmlFor="remember" className="text-sm text-muted-foreground cursor-pointer">
        {ui('Remember me for 30 days')}
      </Label>
    </div>
  );
}
