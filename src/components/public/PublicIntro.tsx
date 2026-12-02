import type { LucideIcon } from "lucide-react";
import { SignalArt } from "@/components/SignalArt";

interface PublicIntroProps {
  section: string;
  title: string;
  description?: string;
  icon: LucideIcon;
  tone: string;
}

export function PublicIntro({ section, title, description, icon: Icon, tone }: PublicIntroProps) {
  return (
    <header className={`page-intro ${tone}`}>
      <SignalArt className="page-intro-art" />
      <div className="flex items-center gap-3">
        <span className="icon-chip icon-chip-solid size-10"><Icon className="size-5" /></span>
        <p className="eyebrow">{section}</p>
      </div>
      <h1 className="display-title mt-5 max-w-3xl">{title}</h1>
      {description && <p className="mt-4 max-w-2xl leading-7 text-muted-foreground">{description}</p>}
    </header>
  );
}
