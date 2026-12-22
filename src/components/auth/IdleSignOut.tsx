import { SessionTimeoutWarning } from '@/components/medical/SessionTimeoutWarning';
import { useSecurityPreferences } from '@/hooks/useSecurityPreferences';
import { useSessionTimeout } from '@/hooks/useSessionTimeout';
import { unsavedWork } from '@/lib/unsavedWork';

/**
 * Signs an idle account out, after a two-minute warning, on the pages outside
 * the clinician's app: the front desk and the administrator's console. The
 * clinician's app does the same (pages/Index.tsx), with the same timeout.
 *
 * A reception computer is shared and is left: without this the day's patients
 * and their phone numbers stayed on screen, signed in, for as long as the tab
 * was open. The timeout is the account's own (Security settings, 5 to 120
 * minutes), and activity in any tab counts (src/lib/sessionActivity.ts).
 */
export function IdleSignOut() {
  const { sessionTimeoutMinutes } = useSecurityPreferences();
  const { showWarning, remainingSeconds, extendSession, logout } = useSessionTimeout({
    timeoutMinutes: sessionTimeoutMinutes,
    warningMinutes: 2,
  });
  return <SessionTimeoutWarning open={showWarning} remainingSeconds={remainingSeconds} unsaved={showWarning && unsavedWork.wouldBeLost()} onExtend={extendSession} onLogout={logout} />;
}
