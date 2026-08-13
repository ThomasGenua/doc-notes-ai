import { useEffect, useState } from "react";
import { AlertOctagon } from "lucide-react";
import { onRateLimited } from "@/lib/api/client";

/**
 * Tells the clinician when the server refused a request, and keeps telling them
 * until it stops.
 *
 * The hazard this exists for is not the delay. It is that a rate-limited
 * request returns no data, and almost every screen renders "no data" and "we
 * could not load the data" identically — an empty allergy list, a zero on a
 * tile, a medication section with nothing in it. On a chart those are not the
 * same statement, and the wrong one is the sort of thing prescribing decisions
 * get made against.
 *
 * Deliberately not a toast. Toasts stack, auto-dismiss, and are missed; the one
 * property needed here is that it stays on screen while the condition lasts.
 * It sits at the top of the viewport above everything, in the destructive
 * palette, and counts down so the wait is a fact rather than a guess.
 */
export function RateLimitNotice() {
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(
    () =>
      onRateLimited(({ retryAfterSeconds }) => {
        // Longest wait wins: several screens refresh at once, and the first
        // response back should not shorten a countdown a later one extended.
        setSecondsLeft((current) => Math.max(current, retryAfterSeconds));
      }),
    [],
  );

  // Depends on whether a countdown is running, not on its value: keying the
  // effect to `secondsLeft` would tear down and recreate the interval every
  // tick, which drifts and makes the countdown lose a second here and there.
  const counting = secondsLeft > 0;
  useEffect(() => {
    if (!counting) return;
    const id = setInterval(() => setSecondsLeft((s) => (s <= 1 ? 0 : s - 1)), 1000);
    return () => clearInterval(id);
  }, [counting]);

  if (secondsLeft <= 0) return null;

  return (
    <div
      // assertive rather than polite: this contradicts what is already on
      // screen, so a screen-reader user needs it now rather than at the next
      // natural pause.
      role="alert"
      aria-live="assertive"
      className="fixed inset-x-0 top-0 z-[100] bg-destructive text-destructive-foreground px-4 py-3 shadow-lg"
    >
      <div className="max-w-4xl mx-auto flex items-start gap-3 text-sm">
        <AlertOctagon className="w-5 h-5 shrink-0 mt-0.5" aria-hidden />
        <div>
          <p className="font-semibold">
            The server is limiting requests — some information on screen may be missing.
          </p>
          <p className="opacity-90">
            Do not rely on what is currently displayed. Reload in {secondsLeft} second
            {secondsLeft === 1 ? "" : "s"}, and if this keeps happening tell whoever runs this
            system: the request limit is likely set too low for the number of people using it.
          </p>
        </div>
      </div>
    </div>
  );
}
