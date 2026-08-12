import { useEffect, useState } from "react";
import {
  FileText,
  Brain,
  Mic,
  Calendar,
  ShieldCheck,
  Activity,
  CheckCircle2,
  Play,
  Pause,
  Circle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Step = {
  id: string;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  render: () => JSX.Element;
};

const StepAmbientNote = () => (
  <div className="p-4 sm:p-6 space-y-3">
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="relative flex h-2 w-2">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-destructive opacity-75" />
        <span className="relative inline-flex rounded-full h-2 w-2 bg-destructive" />
      </span>
      Recording · 00:47 · Ambient scribe
    </div>
    <div className="flex items-end gap-1 h-10">
      {[6, 12, 20, 32, 26, 18, 28, 34, 22, 14, 24, 30, 18, 10, 20].map((h, i) => (
        <div
          key={i}
          className="w-1.5 bg-primary/70 rounded-full animate-pulse"
          style={{ height: `${h}px`, animationDelay: `${i * 80}ms` }}
        />
      ))}
    </div>
    <div className="rounded-lg bg-muted/50 p-3 text-sm text-foreground/90 leading-relaxed">
      <span className="text-muted-foreground">Transcript · </span>
      "…patient reports intermittent chest tightness on exertion for the past
      three weeks, denies radiation, no diaphoresis…"
    </div>
    <div className="grid grid-cols-2 gap-2 text-xs">
      <div className="rounded-md border border-border p-2">
        <div className="font-semibold text-foreground">S — Subjective</div>
        <div className="text-muted-foreground">Chest tightness on exertion x3wk</div>
      </div>
      <div className="rounded-md border border-border p-2">
        <div className="font-semibold text-foreground">A — Assessment</div>
        <div className="text-muted-foreground">R/O stable angina (I20.9)</div>
      </div>
    </div>
  </div>
);

const StepDifferential = () => (
  <div className="p-4 sm:p-6 space-y-3">
    <div className="text-xs text-muted-foreground">AI differential diagnosis</div>
    {[
      { name: "Stable angina pectoris", code: "I20.9", conf: 82 },
      { name: "GERD", code: "K21.9", conf: 54 },
      { name: "Costochondritis", code: "M94.0", conf: 31 },
    ].map((d) => (
      <div key={d.code} className="rounded-lg border border-border p-3">
        <div className="flex items-center justify-between text-sm">
          <div className="font-medium text-foreground">{d.name}</div>
          <span className="text-xs text-muted-foreground">{d.code}</span>
        </div>
        <div className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden">
          <div
            className="h-full bg-primary transition-all duration-700"
            style={{ width: `${d.conf}%` }}
          />
        </div>
        <div className="mt-1 text-[11px] text-muted-foreground">
          {d.conf}% confidence · 3 citations
        </div>
      </div>
    ))}
  </div>
);

const StepCds = () => (
  <div className="p-4 sm:p-6 space-y-3">
    <div className="text-xs text-muted-foreground">Clinical decision support</div>
    <div className="rounded-lg border border-warning/40 bg-warning/10 p-3">
      <div className="flex items-start gap-2">
        <ShieldCheck className="w-4 h-4 text-warning mt-0.5" />
        <div className="text-sm">
          <div className="font-semibold text-foreground">Drug interaction</div>
          <div className="text-muted-foreground">
            Simvastatin + Clarithromycin — major. Consider azithromycin or hold statin.
          </div>
        </div>
      </div>
    </div>
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-start gap-2">
        <CheckCircle2 className="w-4 h-4 text-primary mt-0.5" />
        <div className="text-sm">
          <div className="font-semibold text-foreground">Care gap closed</div>
          <div className="text-muted-foreground">
            Lipid panel ordered · HEDIS SPC measure satisfied.
          </div>
        </div>
      </div>
    </div>
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-start gap-2">
        <Activity className="w-4 h-4 text-primary mt-0.5" />
        <div className="text-sm">
          <div className="font-semibold text-foreground">PGx alert</div>
          <div className="text-muted-foreground">
            CYP2C19 poor metabolizer — clopidogrel effectiveness reduced.
          </div>
        </div>
      </div>
    </div>
  </div>
);

const StepSchedule = () => (
  <div className="p-4 sm:p-6 space-y-2">
    <div className="text-xs text-muted-foreground">Today · Dr. Chen · 8 visits</div>
    {[
      { t: "09:00", n: "Alicia Rowe", r: "Follow-up · HTN", s: "arrived" },
      { t: "09:20", n: "Marcus Vale", r: "New · chest pain", s: "in room" },
      { t: "09:45", n: "Priya Shah", r: "Well visit", s: "on-time" },
      { t: "10:15", n: "Jordan Kim", r: "Telehealth · med refill", s: "video" },
    ].map((v) => (
      <div
        key={v.t}
        className="flex items-center justify-between rounded-lg border border-border p-3 text-sm"
      >
        <div className="flex items-center gap-3">
          <div className="text-xs font-mono text-muted-foreground w-12">{v.t}</div>
          <div>
            <div className="font-medium text-foreground">{v.n}</div>
            <div className="text-xs text-muted-foreground">{v.r}</div>
          </div>
        </div>
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary/10 text-primary">
          {v.s}
        </span>
      </div>
    ))}
  </div>
);

const StepSecurity = () => (
  <div className="p-4 sm:p-6 space-y-3">
    <div className="text-xs text-muted-foreground">Safeguards built into the product</div>
    <div className="grid grid-cols-2 gap-2">
      {[
        // Everything here is a property of the code and can be pointed at.
        //
        // Removed, and why: "SOC 2 II — Audited" (no audit has been performed),
        // "HIPAA — BAA available" and "GDPR — EU data rights" (statements about
        // contracts and process, not about the software, and neither is
        // something this repository can evidence), and "AES-256 — At rest +
        // TLS 1.3" (true only of a deployment configured that way — the code
        // does not and cannot guarantee it).
        //
        // A compliance badge nobody can substantiate is the same defect as a
        // screen reporting work it never did.
        { l: "RLS", d: "Row-level access control, enforced in Postgres" },
        { l: "Audit log", d: "Hash-chained per clinician" },
        { l: "AI disclosure", d: "Recorded before any chart data is sent" },
        { l: "Backups", d: "Encrypted, with a tested restore" },
      ].map((b) => (
        <div key={b.l} className="rounded-lg border border-border p-3">
          <div className="text-sm font-semibold text-foreground">{b.l}</div>
          <div className="text-xs text-muted-foreground">{b.d}</div>
        </div>
      ))}
    </div>
    <div className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
      <div className="flex items-center gap-2 text-foreground">
        <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
        <span className="font-medium">Immutable audit trail</span>
      </div>
      <div className="mt-1 font-mono">
        14:02 · Dr. Chen viewed chart #4821 · sha256 chain OK
      </div>
    </div>
  </div>
);

const steps: Step[] = [
  { id: "scribe", title: "Ambient AI Scribe", subtitle: "Record a visit — get a SOAP note", icon: Mic, render: StepAmbientNote },
  { id: "ddx", title: "AI Differential", subtitle: "Ranked diagnoses with citations", icon: Brain, render: StepDifferential },
  { id: "cds", title: "Decision Support", subtitle: "DDI, PGx, and care gap alerts", icon: ShieldCheck, render: StepCds },
  { id: "sched", title: "Smart Schedule", subtitle: "See your day at a glance", icon: Calendar, render: StepSchedule },
  { id: "sec", title: "Security & Compliance", subtitle: "Access control, audit trail, AI disclosure", icon: FileText, render: StepSecurity },
];

export function DemoTour() {
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setActive((i) => (i + 1) % steps.length), 4200);
    return () => clearInterval(id);
  }, [playing]);

  const Current = steps[active].render;

  return (
    <div className="rounded-2xl border border-border bg-card shadow-2xl overflow-hidden">
      {/* Window chrome */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-muted/40">
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-destructive/70" />
          <span className="w-2.5 h-2.5 rounded-full bg-warning/70" />
          <span className="w-2.5 h-2.5 rounded-full bg-primary/70" />
        </div>
        <div className="text-[11px] text-muted-foreground font-mono truncate">
          gptdoc / demo · live tour
        </div>
        <button
          onClick={() => setPlaying((p) => !p)}
          className="text-muted-foreground hover:text-foreground transition-colors"
          aria-label={playing ? "Pause tour" : "Play tour"}
        >
          {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
      </div>

      <div className="grid md:grid-cols-[220px_1fr] min-h-[380px]">
        {/* Step list */}
        <div className="border-b md:border-b-0 md:border-r border-border bg-muted/20 p-2 flex md:flex-col gap-1 overflow-x-auto">
          {steps.map((s, i) => {
            const Icon = s.icon;
            const isActive = i === active;
            return (
              <button
                key={s.id}
                onClick={() => {
                  setActive(i);
                  setPlaying(false);
                }}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors shrink-0 md:w-full",
                  isActive
                    ? "bg-primary/10 text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                )}
              >
                <Icon className={cn("w-4 h-4 shrink-0", isActive ? "text-primary" : "")} />
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate">{s.title}</div>
                  <div className="text-[10px] text-muted-foreground truncate hidden md:block">
                    {s.subtitle}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Panel */}
        <div key={active} className="animate-in fade-in slide-in-from-right-2 duration-500">
          <Current />
        </div>
      </div>

      {/* Progress + controls */}
      <div className="flex items-center justify-between px-4 py-2.5 border-t border-border bg-muted/30">
        <div className="flex items-center gap-1.5">
          {steps.map((_, i) => (
            <Circle
              key={i}
              className={cn(
                "w-2 h-2",
                i === active
                  ? "fill-primary text-primary"
                  : "fill-muted-foreground/30 text-muted-foreground/30"
              )}
            />
          ))}
        </div>
        <div className="text-[11px] text-muted-foreground">
          Step {active + 1} of {steps.length} · {steps[active].title}
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-xs"
          onClick={() => setActive((i) => (i + 1) % steps.length)}
        >
          Next →
        </Button>
      </div>
    </div>
  );
}
