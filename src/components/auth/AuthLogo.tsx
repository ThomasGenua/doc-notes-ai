import { Stethoscope } from 'lucide-react';

interface AuthLogoProps {
  title: string;
  subtitle?: string;
}

export function AuthLogo({ title, subtitle }: AuthLogoProps) {
  return (
    <div className="text-center">
      <div className="w-16 h-16 rounded-2xl bg-primary flex items-center justify-center mx-auto mb-4 shadow-lg">
        <Stethoscope className="w-8 h-8 text-primary-foreground" />
      </div>
      <h1 className="text-2xl font-bold text-foreground">{title}</h1>
      {subtitle && (
        <p className="text-muted-foreground mt-2">{subtitle}</p>
      )}
    </div>
  );
}
