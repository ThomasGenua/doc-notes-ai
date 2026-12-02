import { Brand } from '@/components/Brand';

interface AuthLogoProps {
  title: string;
  subtitle?: string;
}

export function AuthLogo({ title, subtitle }: AuthLogoProps) {
  return (
    <div className="text-center">
      <Brand className="mb-5" />
      <h1 className="text-2xl font-bold text-foreground">{title}</h1>
      {subtitle && (
        <p className="text-muted-foreground mt-2">{subtitle}</p>
      )}
    </div>
  );
}
