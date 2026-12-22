import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslation } from "@/hooks/useUiTranslation";

/**
 * Where to turn right now, for a patient whose answer says they may not be safe.
 *
 * The portal is not watched. Its clinic reads an answer the next time someone
 * opens GPTDoc, which can be days away, so the screen has to say who does pick
 * up now. The numbers work across Canada and the United States.
 */
function CrisisPanel({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="space-y-3 rounded-lg border border-destructive bg-destructive/10 p-4 text-sm">
      {children}
    </div>
  );
}

/** For any answer but "Not at all" to the question about self-harm. */
export function SelfHarmHelp() {
  const ui = useUiTranslation();
  return (
    <CrisisPanel>
      <p className="font-semibold">{ui("You do not have to wait for your clinic to get help.")}</p>
      <p>{ui("If you are in danger or might act on these thoughts, call 911 now.")}</p>
      <p>{ui("To talk to someone at any time, call or text 988, the suicide crisis helpline. It is free and open 24 hours a day.")}</p>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="destructive"><a href="tel:911">{ui("Call 911")}</a></Button>
        <Button asChild variant="outline"><a href="tel:988">{ui("Call 988")}</a></Button>
        <Button asChild variant="outline"><a href="sms:988">{ui("Text 988")}</a></Button>
      </div>
    </CrisisPanel>
  );
}

/** For "No" to feeling physically safe at home. */
export function UnsafeHomeHelp() {
  const ui = useUiTranslation();
  return (
    <CrisisPanel>
      <p className="font-semibold">{ui("You do not have to wait for your clinic to get help.")}</p>
      <p>{ui("If you are not safe at home, call 911 when you are in danger. Call 211 at any time to find a safe place or support near you.")}</p>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="destructive"><a href="tel:911">{ui("Call 911")}</a></Button>
        <Button asChild variant="outline"><a href="tel:211">{ui("Call 211")}</a></Button>
      </div>
    </CrisisPanel>
  );
}
