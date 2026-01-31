import { useMemo } from 'react';
import { Progress } from '@/components/ui/progress';
import { Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PasswordStrengthIndicatorProps {
  password: string;
}

interface Requirement {
  label: string;
  test: (password: string) => boolean;
}

const requirements: Requirement[] = [
  { label: 'At least 8 characters', test: (p) => p.length >= 8 },
  { label: 'Contains uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'Contains lowercase letter', test: (p) => /[a-z]/.test(p) },
  { label: 'Contains number', test: (p) => /[0-9]/.test(p) },
  { label: 'Contains special character', test: (p) => /[!@#$%^&*(),.?":{}|<>]/.test(p) },
];

function getStrengthLevel(score: number): { label: string; color: string; bgColor: string } {
  if (score <= 1) return { label: 'Weak', color: 'text-red-500', bgColor: 'bg-red-500' };
  if (score <= 2) return { label: 'Fair', color: 'text-orange-500', bgColor: 'bg-orange-500' };
  if (score <= 3) return { label: 'Good', color: 'text-yellow-500', bgColor: 'bg-yellow-500' };
  if (score <= 4) return { label: 'Strong', color: 'text-green-500', bgColor: 'bg-green-500' };
  return { label: 'Very Strong', color: 'text-emerald-500', bgColor: 'bg-emerald-500' };
}

export function PasswordStrengthIndicator({ password }: PasswordStrengthIndicatorProps) {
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
          <span className="text-xs text-muted-foreground">Password strength</span>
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
              key={req.label}
              className={cn(
                "flex items-center gap-2 text-xs transition-colors",
                isMet ? "text-green-600 dark:text-green-400" : "text-muted-foreground"
              )}
            >
              {isMet ? (
                <Check className="w-3 h-3" />
              ) : (
                <X className="w-3 h-3" />
              )}
              <span>{req.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
