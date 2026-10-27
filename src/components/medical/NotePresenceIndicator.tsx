import { useEffect, useState } from "react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Users, AlertTriangle } from "lucide-react";
import { useUiTranslation } from "@/hooks/useUiTranslation";

interface PresenceState {
  user_id: string;
  email?: string;
  editing: boolean;
  online_at: string;
}

interface Props {
  noteId: string;
  isEditing?: boolean;
}

/**
 * Live presence indicator for a SOAP note. Uses api Realtime presence
 * to show which other clinicians have the same note open and warns if
 * another user is actively editing concurrently.
 */
export function NotePresenceIndicator({ noteId, isEditing = false }: Props) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [others, setOthers] = useState<PresenceState[]>([]);

  useEffect(() => {
    if (!user || !noteId) return;
    const channel = api.channel(`note:${noteId}`, {
      config: { presence: { key: user.id } },
    });

    channel
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState<PresenceState>();
        const all = Object.values(state).flat() as PresenceState[];
        setOthers(all.filter((p) => p.user_id !== user.id));
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          // Presence is best effort: a lost connection hides other viewers, nothing more.
          channel.track({
            user_id: user.id,
            email: user.email,
            editing: isEditing,
            online_at: new Date().toISOString(),
          }).catch(() => undefined);
        }
      });

    return () => {
      channel.unsubscribe();
    };
  }, [noteId, user, isEditing]);

  // Update editing flag when it changes
  useEffect(() => {
    if (!user || !noteId) return;
    const ch = api.getChannels().find((c) => c.topic === `realtime:note:${noteId}`);
    ch?.track({
      user_id: user.id,
      email: user.email,
      editing: isEditing,
      online_at: new Date().toISOString(),
    }).catch(() => undefined);
  }, [isEditing, noteId, user]);

  if (others.length === 0) return null;
  const editors = others.filter((o) => o.editing);

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge
            variant={editors.length > 0 ? "destructive" : "secondary"}
            className="gap-1"
          >
            {editors.length > 0 ? (
              <AlertTriangle className="w-3 h-3" />
            ) : (
              <Users className="w-3 h-3" />
            )}
            {editors.length > 0
              ? ui("{viewing} viewing · {editing} editing", { viewing: others.length, editing: editors.length })
              : ui("{count} viewing", { count: others.length })}
          </Badge>
        </TooltipTrigger>
        <TooltipContent>
          <div className="text-xs space-y-1">
            {others.map((o) => (
              <div key={o.user_id}>
                {o.email || o.user_id.slice(0, 8)}
                {o.editing && (
                  <span className="ml-1 text-destructive">{ui("(editing)")}</span>
                )}
              </div>
            ))}
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
