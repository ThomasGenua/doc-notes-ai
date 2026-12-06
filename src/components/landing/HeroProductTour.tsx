import { useEffect, useState } from "react";
import { ArrowRight, AudioLines, CalendarDays, Check, CheckCircle2, Circle, FileText, ListChecks, Mic, Pause, Play, ShieldCheck } from "lucide-react";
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

function TourMiniCards({ fr }: { fr: boolean }) {
  return (
    <div className="tour-floats" aria-hidden="true">
      <div className="tour-float float-transcript">
        <span className="tour-sticker">
          <span className="sticker-icon bg-mint"><ListChecks /></span>
          {fr ? "Transcription prête" : "Transcript ready"}
        </span>
      </div>
      <div className="tour-float float-wave">
        <span className="tour-sticker">
          <Mic />
          <svg width="54" height="22" viewBox="0 0 54 22" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
            <path d="M2 9v4m5-8v12m5-10v8m5-13v18m5-14v10m5-7v4m5-11v18m5-15v12m5-9v6m5-10v14m5-9v4" />
          </svg>
        </span>
      </div>
      <div className="tour-float float-soap">
        <span className="tour-sticker">
          <span className="sticker-icon bg-violet"><FileText /></span>
          {fr ? "Brouillon SOAP" : "SOAP note drafted"}
        </span>
      </div>
      <div className="tour-float float-signed">
        <span className="tour-sticker"><Check />{fr ? "Note signée" : "Signed"}</span>
      </div>
    </div>
  );
}

function TourPanel({ active, fr }: { active: number; fr: boolean }) {
  if (active === 0) return (
    <>
      <div className="tour-wave">
        <div className="flex items-center justify-between gap-3 text-xs font-medium">
          <span className="inline-flex items-center gap-2"><span className="size-2 rounded-full bg-coral" />{fr ? "Enregistrement" : "Recording"}</span>
          <span className="tabular-nums">08:42</span>
        </div>
        <div className="mt-2 flex h-[60px] items-center gap-[3px]" aria-hidden="true">
          {wave.map((height, i) => <span key={i} className="wave-bar" style={{ height: height + "%", animationDelay: `-${i * 90}ms` }} />)}
        </div>
      </div>
      <div className="mt-3 border-l-[3px] border-primary pl-3">
        <p className="font-semibold">{fr ? "Transcription" : "Transcript"}</p>
        <p className="tour-line mt-1 leading-relaxed text-muted-foreground">{fr ? "« Aujourd’hui, j’aimerais parler de mon suivi. »" : "“Today I’d like to talk about my follow-up.”"}</p>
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
      {lines.map(([label, body]) => <div key={label} className="tour-line border-l-2 border-violet py-1 pl-3"><strong className="text-violet-ink">{label}</strong><p>{body}</p></div>)}</>;
  }
  if (active === 2) {
    const entries = [
      ["09:00", "A. Morgan", fr ? "Note signée" : "Note signed"],
      ["09:30", "J. Patel", fr ? "À réviser" : "Ready to review"],
      ["10:15", "S. Williams", fr ? "Transcription" : "Transcribing"],
      ["11:00", "R. Chen", fr ? "À venir" : "Upcoming"],
    ];
    return <><p className="mb-2 font-medium text-muted-foreground">{fr ? "Exemple d’horaire" : "Example schedule"}</p>
      {entries.map(([time, name, status]) => <div key={time} className="flex items-center gap-2 border-b py-2 last:border-0"><span className="tabular-nums text-muted-foreground">{time}</span><strong>{name}</strong><span className="ml-auto text-right text-sun-ink">{status}</span></div>)}</>;
  }
  const items = fr ? ["Confirmer les détails cliniques", "Modifier l’évaluation et le plan", "Approuver la note finale", "Exporter vers le DME"] : ["Confirm clinical details", "Edit assessment and plan", "Approve the final note", "Export to your EMR"];
  return <><p className="mb-2 font-medium text-muted-foreground">{fr ? "Réviser avant l’ajout au dossier médical" : "Review before it enters the medical record"}</p>
    {items.map((item, i) => { const Icon = i < 2 ? CheckCircle2 : Circle; return <div key={item} className="flex items-center gap-2 border-b py-2 last:border-0"><Icon className="size-4 text-coral-ink" aria-hidden="true" />{item}</div>; })}</>;
}

export function HeroProductTour({ inView }: { inView: boolean }) {
  const { language } = useLanguage();
  const fr = language === "fr";
  const [active, setActive] = useState(0);
  const [reduced, setReduced] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [autoplay, setPlaying] = useState(true);
  const playing = autoplay && !reduced;

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(preference.matches);
    preference.addEventListener("change", onChange);
    return () => preference.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (!playing || !inView) return;
    const timer = window.setInterval(() => setActive(value => (value + 1) % steps.length), 4200);
    return () => window.clearInterval(timer);
  }, [playing, inView]);

  return (
    <div className="tour-stage" data-playing={playing}>
      <SignalArt className="tour-art" />
      <TourMiniCards fr={fr} />
      <div className="tour-window">
        <div className="grid min-h-11 grid-cols-[2.5rem_minmax(0,1fr)_2.5rem] items-center gap-1 border-b bg-muted/60 px-3 sm:px-4">
          <span className="flex gap-1" aria-hidden="true"><i className="size-2 rounded-full bg-coral" /><i className="size-2 rounded-full bg-sun" /><i className="size-2 rounded-full bg-primary" /></span>
          <span className="text-center text-xs font-medium text-muted-foreground">{fr ? "Exemple de consultation" : "Illustrative consultation"}</span>
          {!reduced && <Button size="icon" variant="ghost" type="button" onClick={() => setPlaying(value => !value)} aria-label={fr ? (playing ? "Mettre l’animation en pause" : "Lire l’animation") : (playing ? "Pause animation" : "Play animation")}>{playing ? <Pause /> : <Play />}</Button>}
        </div>
        <div className="p-4 sm:p-5">
          <div className="tour-panels mb-4">
            {steps.map((item, index) => (
              <div key={item.en} aria-hidden={index !== active} className={cn("tour-heading flex items-center gap-3", item.tone)}>
                <span className="icon-chip"><item.icon className="size-5" /></span>
                <div><p className="font-display text-xl font-semibold leading-tight">{fr ? item.fr : item.en}</p><p className="text-xs text-muted-foreground">{item.sub[fr ? 1 : 0]}</p></div>
                <AudioLines className="ml-auto size-6 shrink-0 text-muted-foreground" aria-hidden="true" />
              </div>
            ))}
          </div>
          <div className="tour-panels text-[13px]">
            {steps.map((item, index) => (
              <div key={item.en} className="tour-panel" aria-hidden={index !== active}>
                <TourPanel active={index} fr={fr} />
              </div>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center border-t bg-muted/40 px-2 py-1 sm:gap-1 sm:px-3">
          {steps.map((item, i) => (
            <button key={item.en} type="button" aria-label={fr ? item.fr : item.en} aria-pressed={i === active} title={fr ? item.fr : item.en}
              onClick={() => { setActive(i); setPlaying(false); }}
              className={cn("grid size-10 shrink-0 place-items-center rounded-xl", i === active ? "bg-mint-wash text-mint-ink" : "text-muted-foreground hover:bg-muted")}>
              <item.icon className="size-4" />
            </button>
          ))}
          <Button type="button" variant="ghost" size="sm" className="ml-auto shrink-0 px-2 sm:px-3.5" onClick={() => { setActive(value => (value + 1) % steps.length); setPlaying(false); }}>{fr ? "Suite" : "Next"}<ArrowRight className="hidden sm:block" /></Button>
        </div>
      </div>
    </div>
  );
}
