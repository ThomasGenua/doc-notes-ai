import { useEffect, useState } from "react";
import { ArrowRight, AudioLines, CalendarDays, CheckCircle2, Circle, FileText, Mic, Pause, Play, ShieldCheck } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import { SignalArt } from "@/components/SignalArt";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const steps = [
  { icon: Mic, en: "Ambient scribe", fr: "Scribe ambiant", sub: ["Capture the visit", "Saisir la visite"], tone: "tone-mint" },
  { icon: FileText, en: "Structured note", fr: "Note structurée", sub: ["Review the draft", "Réviser le brouillon"], tone: "tone-violet" },
  { icon: CalendarDays, en: "Clinical day", fr: "Journée clinique", sub: ["Track every visit", "Suivre les visites"], tone: "tone-sun" },
  { icon: ShieldCheck, en: "Doctor review", fr: "Révision médicale", sub: ["Approve before export", "Approuver avant l’export"], tone: "tone-coral" },
] as const;

const wave = [12, 22, 16, 36, 50, 30, 17, 24, 40, 55, 44, 25, 15, 30, 46, 60, 42, 19, 13, 24, 40, 29, 18, 11, 22, 34, 46, 31, 19, 13, 23, 38, 28, 16, 9, 15, 24, 15, 10, 6];

function TourPanel({ active, fr }: { active: number; fr: boolean }) {
  if (active === 0) return (
    <>
      <div className="tour-wave">
        <div className="flex items-center justify-between gap-3 text-xs font-semibold">
          <span className="inline-flex items-center gap-2"><span className="size-2 rounded-full bg-coral" />{fr ? "Enregistrement" : "Recording"}</span>
          <span className="font-mono tabular-nums">08:42</span>
        </div>
        <div className="mt-2 flex h-[60px] items-center gap-[3px]" aria-hidden="true">
          {wave.map((height, i) => <span key={i} className="wave-bar" style={{ height: height + "%", animationDelay: `-${i * 90}ms` }} />)}
        </div>
      </div>
      <div className="mt-3 border-l-[3px] border-primary pl-3">
        <p className="font-semibold">{fr ? "Transcription" : "Transcript"}</p>
        <p className="mt-1 leading-relaxed text-muted-foreground">{fr ? "Le patient respire mieux depuis l’ajustement du traitement…" : "Patient reports improved breathing since the medication adjustment…"}</p>
      </div>
    </>
  );
  if (active === 1) {
    const lines = fr ? [
      ["Subjectif", "Amélioration des symptômes, aucune nouvelle inquiétude."],
      ["Évaluation", "La réponse au traitement demeure favorable."],
      ["Plan", "Poursuivre le traitement et revoir dans quatre semaines."],
    ] : [
      ["Subjective", "Symptoms improving; no new concerns."],
      ["Assessment", "Response to therapy remains favourable."],
      ["Plan", "Continue treatment and review in four weeks."],
    ];
    return <><p className="mb-2 font-medium text-muted-foreground">{fr ? "Brouillon SOAP généré" : "SOAP draft generated"}</p>
      {lines.map(([label, body]) => <div key={label} className="border-l-2 border-violet py-1 pl-3"><strong className="text-violet-ink">{label}</strong><p>{body}</p></div>)}</>;
  }
  if (active === 2) {
    const entries = [
      ["09:00", "A. Morgan", fr ? "Note signée" : "Note signed"],
      ["09:30", "J. Patel", fr ? "À réviser" : "Ready to review"],
      ["10:15", "S. Williams", fr ? "Transcription" : "Transcribing"],
      ["11:00", "R. Chen", fr ? "À venir" : "Upcoming"],
    ];
    return <><p className="mb-2 font-medium text-muted-foreground">{fr ? "Aujourd’hui · 8 visites" : "Today · 8 visits"}</p>
      {entries.map(([time, name, status]) => <div key={time} className="flex items-center gap-2 border-b py-2 last:border-0"><span className="tabular-nums text-muted-foreground">{time}</span><strong>{name}</strong><span className="ml-auto text-right text-sun-ink">{status}</span></div>)}</>;
  }
  const items = fr ? ["Confirmer les détails cliniques", "Modifier l’évaluation et le plan", "Approuver la note finale", "Exporter vers le DME"] : ["Confirm clinical details", "Edit assessment and plan", "Approve the final note", "Export to your EMR"];
  return <><p className="mb-2 font-medium text-muted-foreground">{fr ? "Réviser avant l’ajout au dossier médical" : "Review before it enters the medical record"}</p>
    {items.map((item, i) => { const Icon = i < 2 ? CheckCircle2 : Circle; return <div key={item} className="flex items-center gap-2 border-b py-2 last:border-0"><Icon className="size-4 text-coral-ink" aria-hidden="true" />{item}</div>; })}</>;
}

export function HeroProductTour() {
  const { language } = useLanguage();
  const fr = language === "fr";
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => { if (preference.matches) setPlaying(false); };
    preference.addEventListener("change", onChange);
    return () => preference.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setActive(value => (value + 1) % steps.length), 4200);
    return () => window.clearInterval(timer);
  }, [playing]);

  const step = steps[active];
  const Icon = step.icon;
  return (
    <div className="tour-stage" data-playing={playing}>
      <SignalArt className="tour-art" />
      <div className="tour-window">
        <div className="flex min-h-11 items-center gap-2 border-b bg-muted/60 px-3 sm:px-4">
          <span className="flex gap-1" aria-hidden="true"><i className="size-2 rounded-full bg-coral" /><i className="size-2 rounded-full bg-sun" /><i className="size-2 rounded-full bg-primary" /></span>
          <span className="mx-auto text-xs font-semibold text-muted-foreground">{fr ? "Flux clinique GPTDoc" : "GPTDoc clinical workflow"}</span>
          <Button size="icon" variant="ghost" type="button" onClick={() => setPlaying(value => !value)} aria-label={fr ? (playing ? "Mettre l’animation en pause" : "Lire l’animation") : (playing ? "Pause animation" : "Play animation")}>{playing ? <Pause /> : <Play />}</Button>
        </div>
        <div className="p-4 sm:p-5">
          <div className={cn("mb-4 flex items-center gap-3", step.tone)}>
            <span className="icon-chip"><Icon className="size-5" /></span>
            <div><p className="font-display text-xl font-bold leading-tight">{fr ? step.fr : step.en}</p><p className="text-xs text-muted-foreground">{step.sub[fr ? 1 : 0]}</p></div>
            <AudioLines className="ml-auto size-6 text-muted-foreground" aria-hidden="true" />
          </div>
          <div key={active} className="tour-panel text-[13px]"><TourPanel active={active} fr={fr} /></div>
        </div>
        <div className="flex items-center border-t bg-muted/40 px-2 py-1 sm:gap-1 sm:px-3">
          {steps.map((item, i) => (
            <button key={item.en} type="button" aria-label={fr ? item.fr : item.en} aria-pressed={i === active} title={fr ? item.fr : item.en}
              onClick={() => { setActive(i); setPlaying(false); }}
              className={cn("grid size-10 shrink-0 place-items-center rounded-xl", i === active ? "bg-mint-wash text-mint-ink" : "text-muted-foreground hover:bg-muted")}>
              <item.icon className="size-4" />
            </button>
          ))}
          <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => setActive(value => (value + 1) % steps.length)}>{fr ? "Suite" : "Next"}<ArrowRight /></Button>
        </div>
      </div>
    </div>
  );
}
