import { useUiTranslation } from '@/hooks/useUiTranslation';
import { FileText, Clock, ChevronRight, Search } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { NoteStatus, PatientNote } from "@/types/medical";
import { cn } from "@/lib/utils";

interface NotesListViewProps {
  notes: PatientNote[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onSelectNote: (note: PatientNote) => void;
}

const STATUS_META: Record<NoteStatus, { label: string; className: string }> = {
  draft: { label: "Draft", className: "bg-muted text-muted-foreground" },
  pending_review: { label: "Pending review", className: "bg-warning/10 text-warning dark:text-warning" },
  approved: { label: "Approved", className: "bg-success/10 text-success dark:text-success" },
  rejected: { label: "Rejected", className: "bg-destructive/15 text-destructive" },
};

const FILTERS: Array<"all" | NoteStatus> = ["all", "draft", "pending_review", "approved", "rejected"];

// Each label written out, so the catalog check can see it.
function filterLabel(id: "all" | NoteStatus, ui: (source: string) => string): string {
  switch (id) {
    case "all": return ui("All");
    case "draft": return ui("Draft");
    case "pending_review": return ui("Pending");
    case "approved": return ui("Approved");
    case "rejected": return ui("Rejected");
    default: return id;
  }
}

export function NotesListView({ notes, onSelectNote, loading = false, error, onRetry }: NotesListViewProps) {
  const ui = useUiTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | NoteStatus>("all");

  const filteredNotes = notes.filter((note) => {
    const status = note.status || "approved";
    if (statusFilter !== "all" && status !== statusFilter) return false;
    const q = searchQuery.toLowerCase();
    return (
      note.patientName.toLowerCase().includes(q) ||
      note.chiefComplaint.toLowerCase().includes(q)
    );
  });

  return (
    <div className="flex flex-col h-full">
      <div className="p-4 md:p-6 border-b border-border space-y-4">
        <h1 className="text-2xl font-semibold text-foreground">{ui("Clinical Notes")}</h1>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={ui("Search by patient name or complaint...")}
            className="pl-10"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((id) => {
            const f = { id };
            const count = f.id === "all" ? notes.length : notes.filter((n) => (n.status || "approved") === f.id).length;
            return (
              <button
                type="button"
                key={f.id}
                onClick={() => setStatusFilter(f.id)}
                className={cn(
                  "px-3 min-h-11 rounded-full text-xs font-medium border transition-colors",
                  statusFilter === f.id
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card border-border text-muted-foreground hover:text-foreground"
                )}
              >
                {filterLabel(f.id, ui)} <span>({count})</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 scrollbar-thin">
        {loading ? <p role="status">{ui("Loading clinical notes…")}</p> : error ? <div role="alert">{error} <button type="button" onClick={onRetry} className="underline">{ui("Retry")}</button></div> : filteredNotes.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center animate-fade-in">
            <div className="w-16 h-16 rounded-2xl bg-accent flex items-center justify-center mb-4">
              <FileText className="w-8 h-8 text-primary" />
            </div>
            <p className="text-muted-foreground">
              {notes.length === 0
                ? ui("No patient notes yet. Create your first note!")
                : ui("No notes match your filters.")}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredNotes.map((note, index) => {
              const status = note.status || "approved";
              const meta = STATUS_META[status];
              return (
                <button
                  type="button"
                  key={note.id}
                  onClick={() => onSelectNote(note)}
                  className={cn(
                    "w-full text-left p-4 bg-card border border-border rounded-xl",
                    "hover:border-primary/30 hover:shadow-elevated transition-all duration-200",
                    "animate-fade-in"
                  )}
                  style={{ animationDelay: `${index * 50}ms` }}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-3 mb-2">
                        <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center flex-shrink-0">
                          <span className="text-sm font-medium text-accent-foreground">
                            {note.patientName
                              .split(" ")
                              .map((n) => n[0])
                              .join("")
                              .toUpperCase()
                              .slice(0, 2)}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-medium text-foreground truncate">{note.patientName}</h3>
                            <Badge variant="outline" className={cn("text-[10px] font-medium border-0", meta.className)}>
                              {ui(meta.label)}
                            </Badge>
                          </div>
                          <p className="text-sm text-muted-foreground truncate">
                            {note.chiefComplaint}
                          </p>
                        </div>
                      </div>
                      <p className="text-sm text-muted-foreground line-clamp-2 mb-3">
                        {note.notes}
                      </p>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Clock className="w-3 h-3" />
                        <span>
                          {ui("{date} at {time}", {
                            date: note.updatedAt.toLocaleDateString(),
                            time: note.updatedAt.toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          }),
                          })}
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="w-5 h-5 text-muted-foreground flex-shrink-0" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
