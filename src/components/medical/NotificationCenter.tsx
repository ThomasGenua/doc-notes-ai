import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCircle2, Info, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useUiLanguage } from "@/hooks/useUiTranslation";
import { formatUiClinicTime, formatUiInstantDate } from "@/lib/clinicTime";

interface GptdocNotification {
  id: string;
  title: string;
  message: string;
  severity: "info" | "warning" | "critical";
  createdAt: Date;
  sourceTable: string;
}

/**
 * GPTDoc notification center — clinical documentation events only.
 * EMR-style labs, hospital tasks, and appointment queues are intentionally omitted.
 */
export function NotificationCenter() {
  const { user } = useAuth();
  const userId = user?.id;
  const language = useUiLanguage();
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<GptdocNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const loadSequence = useRef(0);

  const fetchNotifications = useCallback(async () => {
    if (!userId) return;
    const sequence = ++loadSequence.current;
    setLoading(true);
    setLoadError(null);
    try {
      const items: GptdocNotification[] = [];

      const { data: alerts, error: alertsError } = await api
        .from("clinical_alerts")
        .select("id, title, description, severity, created_at, is_dismissed")
        .eq("physician_id", userId)
        .eq("is_dismissed", false)
        .order("created_at", { ascending: false })
        .limit(50);

      if (sequence !== loadSequence.current) return;
      if (alertsError) throw alertsError;

      for (const a of alerts ?? []) {
        // Keep only GPTDoc-relevant alert categories when tagged; otherwise include as system message.
        items.push({
          id: a.id,
          title: a.title || "GPTDoc update",
          message: a.description || "",
          severity: (a.severity as GptdocNotification["severity"]) || "info",
          createdAt: new Date(a.created_at),
          sourceTable: "clinical_alerts",
        });
      }

      items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      setNotifications(items);
    } catch (error) {
      if (sequence !== loadSequence.current) return;
      setLoadError("Notifications could not be loaded. Your data has not been changed.");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    setNotifications([]); setActionError(null); setLoadError(null);
    if (userId) void fetchNotifications();
    else setLoading(false);
    return () => { loadSequence.current += 1; };
  }, [userId, fetchNotifications]);

  const dismiss = async (item: GptdocNotification) => {
    if (item.sourceTable !== "clinical_alerts" || dismissing) return;
    setActionError(null);
    setDismissing(item.id);
    const { error } = await api.from("clinical_alerts").update({ is_dismissed: true, dismissed_at: new Date().toISOString() }).eq("id", item.id);
    setDismissing(null);
    if (error) { setActionError("The notification was not dismissed. Please try again."); return; }
    setNotifications((prev) => prev.filter((n) => n.id !== item.id));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-border p-4 md:p-6">
        <h1 className="text-2xl font-semibold">Notifications</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          GPTDoc updates such as note review reminders, verification status, and system messages.
        </p>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        {actionError && <p role="alert" className="text-destructive">{actionError}</p>}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading…
          </div>
        ) : loadError ? (
          <div role="alert" className="text-sm text-destructive">{loadError}<Button variant="link" onClick={() => void fetchNotifications()}>Retry notifications</Button></div>
        ) : notifications.length === 0 ? (
          <div className="mx-auto flex max-w-md flex-col items-center rounded-xl border border-dashed border-border p-10 text-center">
            <CheckCircle2 className="h-8 w-8 text-success" />
            <h2 className="mt-3 font-medium">You&apos;re all caught up</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              There are no GPTDoc notifications right now. Clinical documentation events will appear here when available.
            </p>
          </div>
        ) : (
          <ul className="mx-auto max-w-2xl space-y-2">
            {notifications.map((item) => (
              <li key={item.id} className="flex gap-3 rounded-xl border border-border bg-card p-4">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                  {item.severity === "info" ? <Info className="h-4 w-4 text-primary" /> : <Bell className="h-4 w-4 text-warning" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{item.title}</span>
                    <Badge variant="secondary" className="text-[10px] capitalize">{item.severity}</Badge>
                  </span>
                  {item.message ? <span className="mt-1 block text-sm text-muted-foreground">{item.message}</span> : null}
                  <span className="mt-2 block text-xs text-muted-foreground">{formatUiInstantDate(item.createdAt, language)} {formatUiClinicTime(item.createdAt, language)}</span>
                </span>
                <Button type="button" variant="ghost" size="sm" className="shrink-0" disabled={dismissing !== null} onClick={() => void dismiss(item)}>
                  Dismiss
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
