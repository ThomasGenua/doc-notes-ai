import { useMemo } from 'react';
import { Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PasswordStrengthIndicatorProps {
  password: string;
  french?: boolean;
}

interface Requirement {
  label: string;
  french: string;
  test: (password: string) => boolean;
}

const requirements: Requirement[] = [
  { label: 'At least 8 characters', french: 'Au moins 8 caractères', test: (p) => p.length >= 8 },
  { label: 'Contains uppercase letter', french: 'Une lettre majuscule', test: (p) => /[A-Z]/.test(p) },
  { label: 'Contains lowercase letter', french: 'Une lettre minuscule', test: (p) => /[a-z]/.test(p) },
  { label: 'Contains number', french: 'Un chiffre', test: (p) => /[0-9]/.test(p) },
  { label: 'Contains special character', french: 'Un caractère spécial', test: (p) => /[!@#$%^&*(),.?":{}|<>]/.test(p) },
];

function getStrengthLevel(score: number): { label: string; color: string; bgColor: string } {
  if (score <= 1) return { label: 'Weak', color: 'text-destructive', bgColor: 'bg-destructive' };
  if (score <= 2) return { label: 'Fair', color: 'text-warning', bgColor: 'bg-warning' };
  if (score <= 3) return { label: 'Good', color: 'text-warning', bgColor: 'bg-warning' };
  if (score <= 4) return { label: 'Strong', color: 'text-success', bgColor: 'bg-success' };
  return { label: 'Very Strong', color: 'text-success', bgColor: 'bg-success' };
}

export function PasswordStrengthIndicator({ password, french = false }: PasswordStrengthIndicatorProps) {
  const { score, metRequirements } = useMemo(() => {
    const met = requirements.map((req) => req.test(password));
    const count = met.filter(Boolean).length;
    
    // Bonus for length
    let bonus = 0;
    if (password.length >= 12) bonus += 1;
    if (password.length >= 16) bonus += 1;
    
    return { 
      score: count + bonus, 
      metRequirements: met 
    };
  }, [password]);

  const strength = getStrengthLevel(score);
  const percentage = Math.min((score / 6) * 100, 100);

  if (!password) return null;

  return (
    <div className="space-y-3 animate-fade-in">
      {/* Progress Bar */}
      <div className="space-y-1.5">
        <div className="flex justify-between items-center">
          <span className="text-xs text-muted-foreground">{french ? 'Robustesse du mot de passe' : 'Password strength'}</span>
          <span className={cn("text-xs font-medium", strength.color)}>
            {french ? ({ Weak: 'Faible', Fair: 'Passable', Good: 'Bonne', Strong: 'Forte', 'Very Strong': 'Très forte' } as Record<string, string>)[strength.label] : strength.label}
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
              key={req.label}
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
              <span>{french ? req.french : req.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
