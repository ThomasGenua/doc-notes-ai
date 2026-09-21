import { useState } from "react";
import { ChevronLeft, ChevronRight, Mic, Sparkles, Stethoscope, FileCheck2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export const WORKFLOW_TOUR_KEY = (userId: string) => `gptdoc_workflow_tour_v1_${userId}`;

interface WorkflowOnboardingProps {
  open: boolean;
  onComplete: () => void;
}

const SLIDES = [
  {
    icon: Stethoscope,
    title: "Welcome to GPTDoc",
    subtitle: "Your AI clinical documentation assistant.",
    body: "GPTDoc helps you record consultations, transcribe encounters, structure clinical notes, and review documentation — without an EMR schedule or pre-built patient chart.",
  },
  {
    icon: Mic,
    title: "Start a consultation",
    subtitle: "Start working immediately.",
    body: "No appointment schedule is required. No pre-created patient is required. Enter a patient number, name, or reference, then start the consultation.",
  },
  {
    icon: Wand2,
    title: "Record or type",
    subtitle: "Capture the encounter your way.",
    body: "Start recording for ambient transcription, or type notes directly into the consultation. GPTDoc can turn either source into structured clinical documentation.",
  },
  {
    icon: Sparkles,
    title: "Review with AI",
    subtitle: "Turn the encounter into structured documentation.",
    body: "GPTDoc transcribes the consultation, structures the documentation, and lets you review and edit. The AI Assistant can answer clinical questions using the current consultation context.",
  },
  {
    icon: FileCheck2,
    title: "Finish and save",
    subtitle: "You're in control.",
    body: "Review the generated note, edit anything necessary, then finalize and save the consultation. You remain the final clinical reviewer.",
  },
] as const;

export function WorkflowOnboarding({ open, onComplete }: WorkflowOnboardingProps) {
  const [step, setStep] = useState(0);
  const slide = SLIDES[step];
  const Icon = slide.icon;
  const isLast = step === SLIDES.length - 1;

  const finish = () => {
    setStep(0);
    onComplete();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) finish(); }}>
      <DialogContent className="sm:max-w-lg gap-0 p-0 overflow-hidden">
        <DialogHeader className="space-y-3 border-b border-border px-6 py-5 text-left">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Icon className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.16em] text-primary">
              Step {step + 1} of {SLIDES.length}
            </p>
            <DialogTitle className="mt-1 text-xl">{slide.title}</DialogTitle>
            <DialogDescription className="mt-1 text-base text-foreground/80">
              {slide.subtitle}
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="px-6 py-5">
          <p className="text-sm leading-relaxed text-muted-foreground">{slide.body}</p>
          <div className="mt-6 flex gap-1.5" aria-hidden="true">
            {SLIDES.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 flex-1 rounded-full ${i === step ? "bg-primary" : "bg-muted"}`}
              />
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-3 sm:px-6">
          <Button type="button" variant="ghost" onClick={finish}>
            Skip
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={step === 0}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              className="gap-1"
            >
              <ChevronLeft className="h-4 w-4" />
              Back
            </Button>
            {isLast ? (
              <Button type="button" variant="medical" onClick={finish}>
                Get Started
              </Button>
            ) : (
              <Button
                type="button"
                variant="medical"
                className="gap-1"
                onClick={() => setStep((s) => Math.min(SLIDES.length - 1, s + 1))}
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}