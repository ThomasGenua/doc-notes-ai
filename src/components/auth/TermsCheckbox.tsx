import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface TermsCheckboxProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

// In order: the first bracketed phrase links to the terms, the second to the policy.
const LINKS = ['/terms', '/privacy'];

/**
 * The agreement at sign-up. The sentence is translated whole, with the two
 * linked phrases in brackets, because the words around a link move between
 * languages ("I agree to the Terms…", "J’accepte les conditions…") and three
 * fragments translated apart would not make a sentence in any of them.
 */
export function TermsCheckbox({ checked, onCheckedChange }: TermsCheckboxProps) {
  const ui = useUiTranslation();
  const parts = ui('I agree to the [Terms of Service] and [Privacy Policy]').split(/\[([^\]]+)\]/);
  return (
    <div className="flex items-start space-x-2">
      <Checkbox
        id="terms"
        checked={checked}
        onCheckedChange={(checked) => onCheckedChange(checked === true)}
        className="mt-1"
      />
      <Label htmlFor="terms" className="text-sm text-muted-foreground leading-relaxed cursor-pointer">
        {parts.map((part, i) =>
          // split() with a capture group puts each bracketed phrase at an odd index.
          i % 2 === 1 ? (
            <a
              key={i}
              href={LINKS[(i - 1) / 2] ?? '/terms'}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {part}
            </a>
          ) : (
            part
          ),
        )}
      </Label>
    </div>
  );
}
