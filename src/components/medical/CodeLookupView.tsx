import { useMemo, useState } from "react";
import { Copy, FileCode } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FEE_REVIEW, searchOhip, type OhipKind } from "../../../server/src/ohip/catalog";
import { sources } from "../../../server/src/ohip/data";
import { WorkspaceTitle } from "./WorkspaceTitle";

export function CodeLookupView({ feeOnly = false }: { feeOnly?: boolean }) {
  const [kind, setKind] = useState<OhipKind>(feeOnly ? "fee" : "diagnostic");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(40);
  const results = useMemo(() => searchOhip(kind, query), [kind, query]);
  const source = sources[kind];

  async function copy(code: string, description: string) {
    try {
      await navigator.clipboard.writeText(`${code} — ${description}`);
      toast.success("Copied code and description");
    } catch {
      toast.error("Could not copy this code");
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:p-6">
      <WorkspaceTitle icon={FileCode} tone="tone-sun" title={feeOnly ? "OHIP physician fee schedule" : "OHIP code lookup"}
        description={kind === "fee" ? FEE_REVIEW : "Ontario Ministry of Health diagnostic codes for physician review."} />
      {!feeOnly && <Tabs value={kind} onValueChange={value => { setKind(value as OhipKind); setLimit(40); }}>
        <TabsList>
          <TabsTrigger value="diagnostic">OHIP diagnostic codes</TabsTrigger>
          <TabsTrigger value="fee">OHIP fee codes</TabsTrigger>
        </TabsList>
      </Tabs>}
      <Input type="search" aria-label="Search by code or description" placeholder="Search by code or description"
        value={query} onChange={event => { setQuery(event.target.value); setLimit(40); }} />
      <p className="text-sm text-muted-foreground" aria-live="polite">{results.length} matching entries</p>
      <ul className="divide-y rounded-lg border">
        {results.slice(0, limit).map(row => (
          <li key={`${row.code}-${row.page}-${row.description}`} className="flex items-start justify-between gap-4 p-3">
            <div>
              <strong className="font-mono">{row.code}</strong> {row.description}
              {row.context && <div className="text-xs text-muted-foreground">{row.context}</div>}
              <a className="text-xs underline" href={`${source.url}#page=${row.page}`} target="_blank" rel="noreferrer">
                Ministry publication, page {row.page}
              </a>
            </div>
            <Button variant="ghost" size="icon" aria-label={`Copy ${row.code}`} onClick={() => void copy(row.code, row.description)}>
              <Copy className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ul>
      {results.length > limit && <Button variant="outline" onClick={() => setLimit(limit + 40)}>Show more codes</Button>}
    </div>
  );
}
