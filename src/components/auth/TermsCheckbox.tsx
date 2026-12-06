import { useLanguage } from '@/hooks/useLanguage';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';

interface TermsCheckboxProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

export function TermsCheckbox({ checked, onCheckedChange }: TermsCheckboxProps) {
  const fr = useLanguage().language === 'fr';
  return (
    <div className="flex items-start space-x-2">
      <Checkbox
        id="terms"
        checked={checked}
        onCheckedChange={(checked) => onCheckedChange(checked === true)}
        className="mt-1"
      />
      <Label htmlFor="terms" className="text-sm text-muted-foreground leading-relaxed cursor-pointer">
        {fr ? 'J’accepte les' : 'I agree to the'}{' '}
        <a
          href="/terms"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center text-primary underline underline-offset-2"
          onClick={(e) => e.stopPropagation()}
        >
          {fr ? 'conditions d’utilisation' : 'Terms of Service'}
        </a>{' '}
        {fr ? 'et la' : 'and'}{' '}
        <a
          href="/privacy"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center text-primary underline underline-offset-2"
          onClick={(e) => e.stopPropagation()}
        >
          {fr ? 'politique de confidentialité' : 'Privacy Policy'}
        </a>
      </Label>
    </div>
  );
}
