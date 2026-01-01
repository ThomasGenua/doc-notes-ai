import { FileText, Clock, ChevronRight, Search } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { PatientNote } from "@/types/medical";
import { cn } from "@/lib/utils";

interface NotesListViewProps {
  notes: PatientNote[];
  onSelectNote: (note: PatientNote) => void;
}

export function NotesListView({ notes, onSelectNote }: NotesListViewProps) {
  const [searchQuery, setSearchQuery] = useState("");

  const filteredNotes = notes.filter(
    (note) =>
      note.patientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      note.chiefComplaint.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-6 border-b border-border">
        <h1 className="text-2xl font-semibold text-foreground mb-4">Patient Notes</h1>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by patient name or complaint..."
            className="pl-10"
          />
        </div>
      </div>

      {/* Notes List */}
      <div className="flex-1 overflow-y-auto p-4 scrollbar-thin">
        {filteredNotes.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center animate-fade-in">
            <div className="w-16 h-16 rounded-2xl bg-accent flex items-center justify-center mb-4">
              <FileText className="w-8 h-8 text-primary" />
            </div>
            <p className="text-muted-foreground">
              {notes.length === 0
                ? "No patient notes yet. Create your first note!"
                : "No notes match your search."}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredNotes.map((note, index) => (
              <button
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
                      <div>
                        <h3 className="font-medium text-foreground">{note.patientName}</h3>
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
                        {note.updatedAt.toLocaleDateString()} at{" "}
                        {note.updatedAt.toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-muted-foreground flex-shrink-0" />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
