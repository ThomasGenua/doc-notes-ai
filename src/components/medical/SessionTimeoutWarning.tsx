import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Clock } from "lucide-react";
import { useUiTranslation } from "@/hooks/useUiTranslation";

interface SessionTimeoutWarningProps {
  open: boolean;
  remainingSeconds: number;
  /** Something on this screen is saved nowhere, and signing out would lose it. */
  unsaved?: boolean;
  onExtend: () => void;
  onLogout: () => void;
}

export function SessionTimeoutWarning({
  open,
  remainingSeconds,
  unsaved = false,
  onExtend,
  onLogout,
}: SessionTimeoutWarningProps) {
  const ui = useUiTranslation();
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  const time = `${minutes}:${seconds.toString().padStart(2, "0")}`;

  return (
    <AlertDialog open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <Clock className="w-5 h-5 text-warning" />
            {ui("Session Timeout Warning")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {ui("Your session will expire in {time} due to inactivity. Would you like to continue your session?", { time })}
            {unsaved && (
              <strong className="mt-2 block text-foreground">
                {ui("Something on this screen has not been saved. It will be lost when you are signed out.")}
              </strong>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onLogout}>{ui("Log Out")}</AlertDialogCancel>
          <AlertDialogAction onClick={onExtend}>{ui("Continue Session")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
