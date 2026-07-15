import { ExternalLink } from "lucide-react";

export interface Citation {
  n?: number;
  title: string;
  source?: string;
  url?: string;
}

interface Props {
  citations: Citation[];
  title?: string;
}

export function CitationList({ citations, title = "Sources" }: Props) {
  if (!citations || citations.length === 0) return null;
  return (
    <div className="mt-4 border-t border-border pt-3">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
        {title}
      </p>
      <ol className="space-y-2">
        {citations.map((c, i) => {
          const n = c.n ?? i + 1;
          return (
            <li key={i} className="text-xs flex gap-2">
              <span className="font-mono text-muted-foreground shrink-0">[{n}]</span>
              <div className="min-w-0 flex-1">
                <p className="text-foreground break-words">{c.title}</p>
                {c.source && <p className="text-muted-foreground">{c.source}</p>}
                {c.url && (
                  <a
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-primary hover:underline break-all"
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="truncate">{c.url}</span>
                  </a>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
