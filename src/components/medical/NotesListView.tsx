import { Clock, FileText, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { WorkspaceTitle } from "./WorkspaceTitle";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NoteStatus, PatientNote } from "@/types/medical";
import { cn } from "@/lib/utils";

interface NotesListViewProps {
  notes: PatientNote[];
  onSelectNote: (note: PatientNote) => void;
  /** Optional map of patientId → external reference for list display. */
  patientRefs?: Record<string, string | undefined>;
  patientFilter?: string | null;
  onClearFilter?: () => void;
}

const STATUS_META: Record<NoteStatus, { label: string; className: string }> = {
  draft: { label: "Draft", className: "bg-muted text-muted-foreground" },
  pending_review: { label: "Needs review", className: "bg-warning/10 text-warning dark:text-warning" },
  approved: { label: "Finalized", className: "bg-success/10 text-success dark:text-success" },
  rejected: { label: "Needs changes", className: "bg-destructive/15 text-destructive" },
};

function dayBucket(date: Date): "today" | "yesterday" | "earlier" {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const yesterday = new Date(start);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date >= start) return "today";
  if (date >= yesterday) return "yesterday";
  return "earlier";
}

const BUCKET_LABEL = { today: "Today", yesterday: "Yesterday", earlier: "Earlier" } as const;

export function NotesListView({ notes, onSelectNote, patientRefs = {}, patientFilter, onClearFilter }: NotesListViewProps) {
  const [searchQuery, setSearchQuery] = useState("");

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return notes
      .filter((note) => {
        if (patientFilter && note.patientId !== patientFilter) return false;
        if (!q) return true;
        const ref = (note.patientId && patientRefs[note.patientId]) || "";
        return (
          note.patientName.toLowerCase().includes(q) ||
          note.chiefComplaint.toLowerCase().includes(q) || note.notes.toLowerCase().includes(q) ||
          ref.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }, [notes, patientRefs, patientFilter, searchQuery]);

  const grouped = useMemo(() => {
    const groups: Record<"today" | "yesterday" | "earlier", PatientNote[]> = {
      today: [],
      yesterday: [],
      earlier: [],
    };
    for (const note of filtered) {
      groups[dayBucket(note.updatedAt)].push(note);
    }
    return groups;
  }, [filtered]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-4 border-b bg-card/80 p-4 md:px-8 md:py-5">
        <WorkspaceTitle icon={FileText} tone="tone-coral" title="Clinical Notes" description="Saved documentation from your consultations. Open a note to review or edit." />
        <div className="relative max-w-2xl">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search clinical notes"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by patient reference or note content…"
            className="pl-10"
          />
        </div>
        {patientFilter && <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Patient reference · {patientRefs[patientFilter] || patientFilter.slice(-8)}</span>
          <Button variant="outline" size="sm" onClick={onClearFilter}>Show all notes</Button>
        </div>}
      </div>

      <div className="flex-1 overflow-y-auto p-4 scrollbar-thin md:p-6">
        {filtered.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center animate-fade-in">
            <div className="empty-illustration">
              <FileText className="size-7" />
            </div>
            <p className="text-muted-foreground">
              {notes.length === 0
                ? "No clinical notes yet. Start a consultation to create one."
                : "No notes match your search."}
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-5xl space-y-8">
            {(["today", "yesterday", "earlier"] as const).map((bucket) => {
              const items = grouped[bucket];
              if (!items.length) return null;
              return (
                <section key={bucket} aria-labelledby={`notes-${bucket}`}>
                  <h2 id={`notes-${bucket}`} className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                    {BUCKET_LABEL[bucket]}
                  </h2>
                  <ul className="space-y-2">
                    {items.map((note) => {
                      const status = note.status || "approved";
                      const meta = STATUS_META[status];
                      const ref = (note.patientId && patientRefs[note.patientId]) || null;
                      return (
                        <li key={note.id}>
                          <button
                            type="button"
                            onClick={() => onSelectNote(note)}
                            className={cn(
                              "flex w-full items-center gap-3 rounded-2xl border bg-card p-4 text-left shadow-card",
                              "transition-colors hover:border-primary/30 hover:bg-muted/30",
                            )}
                          >
                            <span className="icon-chip tone-coral size-10">
                              <FileText className="h-4 w-4" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-foreground">SOAP Note</span>
                                <Badge variant="outline" className={cn("border-0 text-xs font-medium", meta.className)}>
                                  {meta.label}
                                </Badge>
                              </span>
                              <span className="mt-0.5 block truncate text-sm text-muted-foreground">
                                {ref ? `Patient ref: ${ref}` : note.patientName}
                                {note.chiefComplaint ? ` · ${note.chiefComplaint}` : ""}
                              </span>
                              <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                                <Clock className="h-3 w-3" />
                                {note.updatedAt.toLocaleString([], {
                                  month: "short",
                                  day: "numeric",
                                  hour: "numeric",
                                  minute: "2-digit",
                                })}
                              </span>
                            </span>
                            <span aria-hidden="true" className="rounded-full border px-3 py-2 text-sm font-semibold">
                              Open
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
