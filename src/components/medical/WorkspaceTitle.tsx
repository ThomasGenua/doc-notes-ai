import type { LucideIcon } from "lucide-react";

interface WorkspaceTitleProps {
  icon: LucideIcon;
  tone: string;
  title: string;
  description?: string;
}

export function WorkspaceTitle({ icon: Icon, tone, title, description }: WorkspaceTitleProps) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span className={`icon-chip ${tone}`}><Icon className="size-5" aria-hidden="true" /></span>
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold leading-tight sm:text-3xl">{title}</h1>
        {description && <p className="mt-1 max-w-prose text-sm leading-relaxed text-muted-foreground">{description}</p>}
      </div>
    </div>
  );
}
