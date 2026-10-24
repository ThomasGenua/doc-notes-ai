import logoUrl from '@/assets/gptdoc-logo.png';

interface AuthLogoProps {
  title: string;
  subtitle?: string;
}

export function AuthLogo({ title, subtitle }: AuthLogoProps) {
  return (
    <div className="text-center">
      <img src={logoUrl} alt="GPTDoc" className="mx-auto mb-5 h-14 w-auto max-w-[220px] object-contain" />
      <h1 className="text-2xl font-bold text-foreground">{title}</h1>
      {subtitle && (
        <p className="text-muted-foreground mt-2">{subtitle}</p>
      )}
    </div>
  );
}
