import { Button } from "@/components/ui/button";
import type { ViewType } from "@/types/medical";

export function AccountSettingsTabs({
  active,
  onNavigate,
}: {
  active: "profile" | "security";
  onNavigate?: (view: ViewType) => void;
}) {
  return (
    <div
      className="inline-flex w-fit gap-1 rounded-full border bg-card p-1 shadow-card"
      aria-label="Account settings sections"
    >
      <Button
        type="button"
        size="sm"
        variant={active === "profile" ? "secondary" : "ghost"}
        onClick={() => onNavigate?.("settings")}
      >
        Profile
      </Button>
      <Button
        type="button"
        size="sm"
        variant={active === "security" ? "secondary" : "ghost"}
        onClick={() => onNavigate?.("security-settings")}
      >
        Security
      </Button>
    </div>
  );
}
