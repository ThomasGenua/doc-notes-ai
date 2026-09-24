import { useState } from "react";
import { ShieldAlert, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useDemoMode } from "@/hooks/useDemoMode";
import { useTwoFactorAuth } from "@/hooks/useTwoFactorAuth";
import type { ViewType } from "@/types/medical";
import { useUiTranslation } from '@/hooks/useUiTranslation';

const DISMISS_KEY = "2fa_nudge_dismissed";

interface TwoFactorNudgeProps {
  currentView: ViewType;
  onNavigate: (view: ViewType) => void;
}

/**
 * Non-blocking reminder for accounts without 2FA enabled. Dismissal is
 * per browser tab (sessionStorage), so it reappears in a new tab rather than
 * being silenced forever — nobody is locked out, but the reminder doesn't
 * just vanish once and never come back.
 *
 * And per clinician: the stored value is the id of whoever dismissed it. A
 * plain flag outlived sign-out, so on a shared workstation the next clinician
 * to sign in to that tab never saw the reminder at all.
 */
export function TwoFactorNudge({ currentView, onNavigate }: TwoFactorNudgeProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const { isEnabled, isLoading, isStatusUnknown } = useTwoFactorAuth();
  const [dismissedBy, setDismissedBy] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY);
    } catch {
      return null;
    }
  });

  // Unknown is not "off": no nagging on the strength of a failed request.
  if (!user || isDemoMode || isLoading || isEnabled || isStatusUnknown || dismissedBy === user.id || currentView === "security-settings") {
    return null;
  }

  const handleDismiss = () => {
    try {
      sessionStorage.setItem(DISMISS_KEY, user.id);
    } catch {
      // ignore storage failures (private browsing, etc.)
    }
    setDismissedBy(user.id);
  };

  return (
    <Alert className="m-3 mb-0 flex items-start gap-3 border-warning/50 bg-warning/10">
      <ShieldAlert className="!static w-5 h-5 text-warning shrink-0 mt-0.5" />
      <AlertDescription className="flex-1 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
        <span>
          {ui("Two-factor authentication isn't enabled on your account. Enable it to add an extra layer of protection for patient data.")}
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <Button size="sm" variant="outline" onClick={() => onNavigate("security-settings")}>
            {ui("Set up 2FA")}
          </Button>
          <Button size="sm" variant="ghost" onClick={handleDismiss} aria-label={ui("Dismiss")}>
            <X className="w-4 h-4" />
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
