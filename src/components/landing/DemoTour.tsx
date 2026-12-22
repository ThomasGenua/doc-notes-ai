import { useEffect, useState } from "react";
import {
  FileText,
  Mic,
  Calendar,
  Send,
  ShieldCheck,
  CheckCircle2,
  Lock,
  Play,
  Pause,
  Circle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/hooks/useLanguage";
import { cn } from "@/lib/utils";

/**
 * The preview beside the landing page's headline.
 *
 * It shows only what the pilot does: record a visit, review and approve the
 * drafted note, the day's book, the handoff to the clinic's EMR, and the
 * safeguards. It used to also show a ranked differential diagnosis with
 * confidence percentages, drug-interaction and pharmacogenomic alerts, and a
 * telehealth visit — while the page around it said clinical AI is off and there
 * is no telehealth. The first thing a clinician saw contradicted the
 * disclaimers they read next. Landing.test.tsx and e2e/landing.spec.ts fail if
 * a step says any of that again.
 *
 * Everything here is fictional and labelled so. The drafted note holds only
 * what was said in the (also fictional) transcript: no diagnosis, no code.
 */

type Lang = "en" | "fr";

interface TourCopy {
  region: string;
  chrome: string;
  pause: string;
  play: string;
  next: string;
  step: (n: number, of: number, title: string) => string;
  steps: [
    { title: string; subtitle: string; recording: string; consent: string; transcript: string; excerpt: string },
    {
      title: string;
      subtitle: string;
      draft: string;
      sections: { key: string; label: string; text: string }[];
      edit: string;
      approve: string;
      locks: string;
    },
    {
      title: string;
      subtitle: string;
      heading: string;
      visits: { time: string; name: string; reason: string; status: string }[];
    },
    {
      title: string;
      subtitle: string;
      heading: string;
      notes: { name: string; state: string; done: boolean }[];
      caption: string;
    },
    {
      title: string;
      subtitle: string;
      heading: string;
      items: { label: string; detail: string }[];
      example: string;
      exampleRow: string;
    },
  ];
}

const COPY: Record<Lang, TourCopy> = {
  en: {
    region: "Product tour",
    chrome: "gptdoc · sample tour",
    pause: "Pause tour",
    play: "Play tour",
    next: "Next",
    step: (n, of, title) => `Step ${n} of ${of} · ${title}`,
    steps: [
      {
        title: "Record the visit",
        subtitle: "Ambient scribe, with the patient's consent",
        recording: "Recording · 00:47",
        consent: "Patient consent confirmed before recording",
        transcript: "Transcript",
        excerpt:
          "“…chest tightness on exertion for about three weeks, no pain spreading to the arm… let's book a stress test.”",
      },
      {
        title: "Review and approve",
        subtitle: "Check the draft against the transcript",
        draft: "Draft · not approved",
        sections: [
          { key: "S", label: "Subjective", text: "Chest tightness on exertion for about 3 weeks. No radiation." },
          { key: "P", label: "Plan", text: "Stress test to be booked." },
        ],
        edit: "Edit",
        approve: "Approve note",
        locks: "Approval locks the note.",
      },
      {
        title: "Today's clinic",
        subtitle: "Book, check in, open the scribe",
        heading: "Today · 4 visits",
        visits: [
          { time: "09:00", name: "Alicia Rowe", reason: "Follow-up", status: "Checked in" },
          { time: "09:20", name: "Marcus Vale", reason: "New patient", status: "In room" },
          { time: "09:45", name: "Priya Shah", reason: "Well visit", status: "Booked" },
          { time: "10:15", name: "Jordan Kim", reason: "Medication review", status: "Booked" },
        ],
      },
      {
        title: "File in your EMR",
        subtitle: "Copy, file, then confirm it yourself",
        heading: "Approved notes",
        notes: [
          { name: "Alicia Rowe", state: "Filing confirmed by clinician", done: true },
          { name: "Marcus Vale", state: "Export attempted", done: false },
          { name: "Priya Shah", state: "Approved · not yet exported", done: false },
        ],
        caption: "Copy or download the note, file it in your EMR, then confirm. GPTDoc records your confirmation, not an EMR receipt.",
      },
      {
        title: "Safeguards",
        subtitle: "Access control, audit trail, AI disclosure",
        heading: "Built into the product",
        items: [
          { label: "Access control", detail: "Enforced in the database, per clinician" },
          { label: "Audit log", detail: "Hash-chained, so tampering shows" },
          { label: "AI disclosure", detail: "Recorded before any chart data is sent" },
          { label: "Backups", detail: "Your operator must verify encryption and recovery" },
        ],
        example: "Example entry",
        exampleRow: "14:02 · chart viewed · chain verified",
      },
    ],
  },
  fr: {
    region: "Visite guidée du produit",
    chrome: "gptdoc · visite illustrative",
    pause: "Mettre la visite en pause",
    play: "Lire la visite",
    next: "Suivant",
    step: (n, of, title) => `Étape ${n} sur ${of} · ${title}`,
    steps: [
      {
        title: "Enregistrer la visite",
        subtitle: "Scripteur ambiant, avec le consentement du patient",
        recording: "Enregistrement · 00:47",
        consent: "Consentement du patient confirmé avant l’enregistrement",
        transcript: "Transcription",
        excerpt:
          "« …oppression thoracique à l’effort depuis environ trois semaines, pas de douleur vers le bras… on va prévoir une épreuve d’effort. »",
      },
      {
        title: "Réviser et approuver",
        subtitle: "Comparez le brouillon à la transcription",
        draft: "Brouillon · non approuvé",
        sections: [
          { key: "S", label: "Subjectif", text: "Oppression thoracique à l’effort depuis environ 3 semaines. Pas d’irradiation." },
          { key: "P", label: "Plan", text: "Épreuve d’effort à prévoir." },
        ],
        edit: "Modifier",
        approve: "Approuver la note",
        locks: "L’approbation verrouille la note.",
      },
      {
        title: "La journée de clinique",
        subtitle: "Réserver, enregistrer l’arrivée, ouvrir le scripteur",
        heading: "Aujourd’hui · 4 visites",
        visits: [
          { time: "09:00", name: "Alicia Rowe", reason: "Suivi", status: "Arrivée enregistrée" },
          { time: "09:20", name: "Marcus Vale", reason: "Nouveau patient", status: "En salle" },
          { time: "09:45", name: "Priya Shah", reason: "Visite de bilan", status: "Réservé" },
          { time: "10:15", name: "Jordan Kim", reason: "Révision des médicaments", status: "Réservé" },
        ],
      },
      {
        title: "Classement dans le DME",
        subtitle: "Copiez, classez, puis confirmez vous-même",
        heading: "Notes approuvées",
        notes: [
          { name: "Alicia Rowe", state: "Classement confirmé par le clinicien", done: true },
          { name: "Marcus Vale", state: "Exportation tentée", done: false },
          { name: "Priya Shah", state: "Approuvée · pas encore exportée", done: false },
        ],
        caption: "Copiez ou téléchargez la note, classez-la dans votre DME, puis confirmez. GPTDoc enregistre votre confirmation, et non un accusé de réception du DME.",
      },
      {
        title: "Garde-fous",
        subtitle: "Contrôle d’accès, journal d’audit, divulgation de l’IA",
        heading: "Intégrés au produit",
        items: [
          { label: "Contrôle d’accès", detail: "Appliqué dans la base de données, par clinicien" },
          { label: "Journal d’audit", detail: "Chaîné par hachage : toute altération se voit" },
          { label: "Divulgation de l’IA", detail: "Consignée avant l’envoi de toute donnée du dossier" },
          { label: "Sauvegardes", detail: "L’exploitant doit vérifier le chiffrement et la récupération" },
        ],
        example: "Exemple d’entrée",
        exampleRow: "14 h 02 · dossier consulté · chaîne vérifiée",
      },
    ],
  },
};

const STEP_ICONS = [Mic, FileText, Calendar, Send, ShieldCheck] as const;
const STEP_COUNT = STEP_ICONS.length;

/** A visitor who has asked their system for less motion gets a tour that waits for them. */
function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  } catch {
    return false;
  }
}

const Bars = () => (
  <div className="flex items-end gap-1 h-10" aria-hidden="true">
    {[6, 12, 20, 32, 26, 18, 28, 34, 22, 14, 24, 30, 18, 10, 20].map((h, i) => (
      <div
        key={i}
        className="w-1.5 bg-primary/70 rounded-full motion-safe:animate-pulse"
        style={{ height: `${h}px`, animationDelay: `${i * 80}ms` }}
      />
    ))}
  </div>
);

function StepRecord({ copy }: { copy: TourCopy["steps"][0] }) {
  return (
    <div className="p-4 sm:p-6 space-y-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="relative flex h-2 w-2" aria-hidden="true">
          <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-destructive opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-destructive" />
        </span>
        {copy.recording}
      </div>
      <Bars />
      <div className="flex items-center gap-2 text-xs text-foreground">
        <CheckCircle2 className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
        {copy.consent}
      </div>
      <div className="rounded-lg bg-muted/50 p-3 text-sm text-foreground/90 leading-relaxed">
        <span className="text-muted-foreground">{copy.transcript} · </span>
        {copy.excerpt}
      </div>
    </div>
  );
}

function StepReview({ copy }: { copy: TourCopy["steps"][1] }) {
  return (
    <div className="p-4 sm:p-6 space-y-3">
      <span className="inline-block rounded-full bg-warning/15 px-2.5 py-0.5 text-[11px] font-medium text-foreground">
        {copy.draft}
      </span>
      <div className="space-y-2">
        {copy.sections.map((s) => (
          <div key={s.key} className="rounded-md border border-border p-3 text-sm">
            <div className="text-xs font-semibold text-foreground">{s.key} — {s.label}</div>
            <div className="text-muted-foreground">{s.text}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs" aria-hidden="true">
        <span className="rounded-md border border-border px-3 py-1.5 text-foreground">{copy.edit}</span>
        <span className="rounded-md bg-primary px-3 py-1.5 text-primary-foreground">{copy.approve}</span>
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        {copy.locks}
      </div>
    </div>
  );
}

function StepClinic({ copy }: { copy: TourCopy["steps"][2] }) {
  return (
    <div className="p-4 sm:p-6 space-y-2">
      <div className="text-xs text-muted-foreground">{copy.heading}</div>
      {copy.visits.map((v) => (
        <div key={v.time} className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
          <div className="flex items-center gap-3 min-w-0">
            <div className="text-xs font-mono text-muted-foreground w-12 shrink-0">{v.time}</div>
            <div className="min-w-0">
              <div className="font-medium text-foreground">{v.name}</div>
              <div className="text-xs text-muted-foreground">{v.reason}</div>
            </div>
          </div>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary/10 text-primary shrink-0">{v.status}</span>
        </div>
      ))}
    </div>
  );
}

function StepHandoff({ copy }: { copy: TourCopy["steps"][3] }) {
  return (
    <div className="p-4 sm:p-6 space-y-2">
      <div className="text-xs text-muted-foreground">{copy.heading}</div>
      {copy.notes.map((n) => (
        <div key={n.name} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
          <div className="font-medium text-foreground">{n.name}</div>
          <span
            className={cn(
              "flex max-w-full items-center gap-1 text-[11px] px-2 py-0.5 rounded-full",
              n.done ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
            )}
          >
            {n.done && <CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
            {n.state}
          </span>
        </div>
      ))}
      <p className="pt-1 text-xs text-muted-foreground">{copy.caption}</p>
    </div>
  );
}

function StepSafeguards({ copy }: { copy: TourCopy["steps"][4] }) {
  // Everything here is a property of the code and can be pointed at.
  //
  // Not claimed, and why: an audit ("SOC 2"), "HIPAA — BAA available" and
  // "GDPR — EU data rights" (statements about contracts and process, not about
  // the software), and "AES-256 at rest + TLS 1.3" (true only of a deployment
  // configured that way). A compliance badge nobody can substantiate is the
  // same defect as a screen reporting work it never did.
  return (
    <div className="p-4 sm:p-6 space-y-3">
      <div className="text-xs text-muted-foreground">{copy.heading}</div>
      <div className="grid grid-cols-2 gap-2">
        {copy.items.map((b) => (
          <div key={b.label} className="rounded-lg border border-border p-3">
            <div className="text-sm font-semibold text-foreground">{b.label}</div>
            <div className="text-xs text-muted-foreground">{b.detail}</div>
          </div>
        ))}
      </div>
      <div className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
        <div className="flex items-center gap-2 text-foreground">
          <CheckCircle2 className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
          <span className="font-medium">{copy.example}</span>
        </div>
        <div className="mt-1 font-mono">{copy.exampleRow}</div>
      </div>
    </div>
  );
}

export function DemoTour() {
  const { language } = useLanguage();
  const copy = COPY[language === "fr" ? "fr" : "en"];
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setActive((i) => (i + 1) % STEP_COUNT), 4200);
    return () => clearInterval(id);
  }, [playing]);

  const panel = [
    <StepRecord key="0" copy={copy.steps[0]} />,
    <StepReview key="1" copy={copy.steps[1]} />,
    <StepClinic key="2" copy={copy.steps[2]} />,
    <StepHandoff key="3" copy={copy.steps[3]} />,
    <StepSafeguards key="4" copy={copy.steps[4]} />,
  ][active];

  return (
    <div role="region" aria-label={copy.region} className="rounded-2xl border border-border bg-card shadow-2xl overflow-hidden">
      {/* Window chrome */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-muted/40">
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span className="w-2.5 h-2.5 rounded-full bg-destructive/70" />
          <span className="w-2.5 h-2.5 rounded-full bg-warning/70" />
          <span className="w-2.5 h-2.5 rounded-full bg-primary/70" />
        </div>
        <div className="text-[11px] text-muted-foreground font-mono truncate">{copy.chrome}</div>
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="text-muted-foreground hover:text-foreground transition-colors p-1"
          aria-label={playing ? copy.pause : copy.play}
        >
          {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
      </div>

      <div className="grid md:grid-cols-[220px_1fr] min-h-[380px]">
        {/* Step list */}
        <div className="border-b md:border-b-0 md:border-r border-border bg-muted/20 p-2 flex md:flex-col gap-1 overflow-x-auto">
          {copy.steps.map((s, i) => {
            const Icon = STEP_ICONS[i];
            const isActive = i === active;
            return (
              <button
                type="button"
                key={s.title}
                aria-current={isActive ? "step" : undefined}
                onClick={() => {
                  setActive(i);
                  setPlaying(false);
                }}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors shrink-0 md:w-full",
                  isActive
                    ? "bg-primary/10 text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <Icon className={cn("w-4 h-4 shrink-0", isActive ? "text-primary" : "")} aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate">{s.title}</div>
                  <div className={cn("text-[11px] truncate hidden md:block", isActive ? "text-foreground/80" : "text-muted-foreground")}>{s.subtitle}</div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Panel */}
        <div
          key={active}
          className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-2 duration-500"
        >
          {panel}
        </div>
      </div>

      {/* Progress + controls */}
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-border bg-muted/30">
        <div className="flex items-center gap-1.5" aria-hidden="true">
          {copy.steps.map((_, i) => (
            <Circle
              key={i}
              className={cn(
                "w-2 h-2",
                i === active ? "fill-primary text-primary" : "fill-muted-foreground/30 text-muted-foreground/30",
              )}
            />
          ))}
        </div>
        <div className="text-[11px] text-muted-foreground text-center">
          {copy.step(active + 1, STEP_COUNT, copy.steps[active].title)}
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-xs"
          onClick={() => {
            setActive((i) => (i + 1) % STEP_COUNT);
            setPlaying(false);
          }}
        >
          {copy.next} →
        </Button>
      </div>
    </div>
  );
}
