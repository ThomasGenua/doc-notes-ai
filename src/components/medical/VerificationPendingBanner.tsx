import { AlertTriangle } from "lucide-react";

interface VerificationPendingBannerProps {
  status: string | null | undefined;
}

export function VerificationPendingBanner({ status }: VerificationPendingBannerProps) {
  if (status !== "pending" && status !== "needs_more_information") return null;

  const needsMore = status === "needs_more_information";

  return (
    <div
      role="status"
      className="border-b border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-50"
    >
      <div className="mx-auto flex max-w-6xl gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <div className="text-sm leading-6">
          <p className="font-semibold">
            {needsMore ? "More information needed for verification" : "Profile verification pending"}
          </p>
          <p>
            {needsMore
              ? "Please provide the additional professional information requested. You can continue using GPTDoc while verification is in progress."
              : "Your professional credentials are currently being reviewed. You can continue using GPTDoc while verification is pending. We'll notify you when your verification is complete."}
          </p>
        </div>
      </div>
    </div>
  );
}
