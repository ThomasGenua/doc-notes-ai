import { useMemo } from 'react';
import { Progress } from '@/components/ui/progress';
import { Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUiTranslation } from '@/hooks/useUiTranslation';

type Ui = ReturnType<typeof useUiTranslation>;

interface PasswordStrengthIndicatorProps {
  password: string;
}

type RequirementId = 'length' | 'uppercase' | 'lowercase' | 'number';

interface Requirement {
  id: RequirementId;
  test: (password: string) => boolean;
}

// The checklist is the rules a password must meet (src/lib/passwordPolicy.ts,
// and the server's copy of them), and nothing else. It also listed "Contains
// special character" with a cross beside it, which read as a fifth rule that
// no password is held to. A symbol still makes the meter stronger.
const requirements: Requirement[] = [
  { id: 'length', test: (p) => p.length >= 8 },
  { id: 'uppercase', test: (p) => /[A-Z]/.test(p) },
  { id: 'lowercase', test: (p) => /[a-z]/.test(p) },
  { id: 'number', test: (p) => /[0-9]/.test(p) },
];
const hasSymbol = (p: string) => /[^A-Za-z0-9]/.test(p);

// Each label is a literal so the catalog check can see it.
function requirementLabel(id: RequirementId, ui: Ui): string {
  switch (id) {
    case 'length': return ui('At least 8 characters');
    case 'uppercase': return ui('Contains uppercase letter');
    case 'lowercase': return ui('Contains lowercase letter');
    case 'number': return ui('Contains number');
  }
}

function getStrengthLevel(score: number, ui: Ui): { label: string; color: string; bgColor: string } {
  if (score <= 1) return { label: ui('Weak'), color: 'text-destructive', bgColor: 'bg-destructive' };
  if (score <= 2) return { label: ui('Fair'), color: 'text-warning', bgColor: 'bg-warning' };
  if (score <= 3) return { label: ui('Good'), color: 'text-warning', bgColor: 'bg-warning' };
  if (score <= 4) return { label: ui('Strong'), color: 'text-success', bgColor: 'bg-success' };
  return { label: ui('Very Strong'), color: 'text-success', bgColor: 'bg-success' };
}

export function PasswordStrengthIndicator({ password }: PasswordStrengthIndicatorProps) {
  const ui = useUiTranslation();
  const { score, metRequirements } = useMemo(() => {
    const met = requirements.map((req) => req.test(password));
    const count = met.filter(Boolean).length;
    
    // Bonus for a symbol and for length
    let bonus = hasSymbol(password) ? 1 : 0;
    if (password.length >= 12) bonus += 1;
    if (password.length >= 16) bonus += 1;
    
    return { 
      score: count + bonus, 
      metRequirements: met 
    };
  }, [password]);

  const strength = getStrengthLevel(score, ui);
  const percentage = Math.min((score / 6) * 100, 100);

  if (!password) return null;

  return (
    <div className="space-y-3 animate-fade-in">
      {/* Progress Bar */}
      <div className="space-y-1.5">
        <div className="flex justify-between items-center">
          <span className="text-xs text-muted-foreground">{ui('Password strength')}</span>
          <span className={cn("text-xs font-medium", strength.color)}>
            {strength.label}
          </span>
        </div>
        <div className="h-2 w-full bg-secondary rounded-full overflow-hidden">
          <div
            className={cn(
              "h-full transition-all duration-300 rounded-full",
              strength.bgColor
            )}
            style={{ width: `${percentage}%` }}
          />
        </div>
      </div>

      {/* Requirements Checklist */}
      <div className="grid grid-cols-1 gap-1">
        {requirements.map((req, index) => {
          const isMet = metRequirements[index];
          return (
            <div
              key={req.id}
              className={cn(
                "flex items-center gap-2 text-xs transition-colors",
                isMet ? "text-success dark:text-success" : "text-muted-foreground"
              )}
            >
              {isMet ? (
                <Check className="w-3 h-3" />
              ) : (
                <X className="w-3 h-3" />
              )}
              <span>{requirementLabel(req.id, ui)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
