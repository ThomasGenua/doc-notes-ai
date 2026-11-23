import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Search, Copy, FileCode, Loader2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { toast } from "sonner";
import { usePracticeJurisdiction } from "@/hooks/usePracticeJurisdiction";
import { hasModule } from "@/lib/jurisdiction";

interface CodeResult {
  code: string;
  description: string;
  category?: string;
}

const COMMON_ICD10 = [
  { code: "J06.9", description: "Acute upper respiratory infection, unspecified", category: "Respiratory" },
  { code: "I10", description: "Essential (primary) hypertension", category: "Cardiovascular" },
  { code: "E11.9", description: "Type 2 diabetes mellitus without complications", category: "Endocrine" },
  { code: "J18.9", description: "Pneumonia, unspecified organism", category: "Respiratory" },
  { code: "N39.0", description: "Urinary tract infection, site not specified", category: "Genitourinary" },
  { code: "M54.5", description: "Low back pain", category: "Musculoskeletal" },
  { code: "F32.9", description: "Major depressive disorder, single episode, unspecified", category: "Mental Health" },
  { code: "K21.0", description: "Gastro-esophageal reflux disease with esophagitis", category: "Digestive" },
];

const COMMON_CPT = [
  { code: "99213", description: "Office visit, established patient, low complexity", category: "E/M" },
  { code: "99214", description: "Office visit, established patient, moderate complexity", category: "E/M" },
  { code: "99215", description: "Office visit, established patient, high complexity", category: "E/M" },
  { code: "99203", description: "Office visit, new patient, low complexity", category: "E/M" },
  { code: "99204", description: "Office visit, new patient, moderate complexity", category: "E/M" },
  { code: "36415", description: "Collection of venous blood by venipuncture", category: "Lab" },
  { code: "81003", description: "Urinalysis, automated, without microscopy", category: "Lab" },
  { code: "85025", description: "Complete blood count (CBC) with differential", category: "Lab" },
];

type ResultSource = 'ai' | 'common-list';

interface SearchState {
  tab: string;
  query: string;
  source: ResultSource;
  results: CodeResult[];
}

/** Keep only well-formed rows; a model can return anything. */
function codeRows(value: unknown): CodeResult[] | null {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { results?: unknown }).results)) return null;
  return ((value as { results: unknown[] }).results)
    .filter((row): row is CodeResult => Boolean(row) && typeof (row as CodeResult).code === 'string' && typeof (row as CodeResult).description === 'string')
    .map(({ code, description, category }) => ({ code, description, category: typeof category === 'string' ? category : undefined }));
}

export function CodeLookupView() {
  const [searchTerm, setSearchTerm] = useState("");
  const [search, setSearch] = useState<SearchState | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState("icd10");
  const sequence = useRef(0);

  // Diagnosis lookup is a clinical tool in every jurisdiction; only the CPT
  // half is a billing screen and therefore gated. Refs #10.
  const { code, jurisdiction } = usePracticeJurisdiction();
  const billsCpt = hasModule(code, "cpt_procedure_coding");
  const diagnosisSystem = jurisdiction.diagnosisSystem;

  const handleSearch = async () => {
    const query = searchTerm.trim();
    if (!query) return;
    const tab = activeTab;
    const request = ++sequence.current;
    setIsLoading(true);
    let next: SearchState;
    const { data, error } = await api.functions.invoke('icd-lookup', { body: { query, type: tab } });
    const rows = error ? null : codeRows(data);
    if (rows) {
      next = { tab, query, source: 'ai', results: rows };
    } else {
      // The lookup service failed: search the built-in common list instead,
      // and say so rather than presenting the list as search results.
      const needle = query.toLowerCase();
      const localCodes = tab === 'icd10' ? COMMON_ICD10 : COMMON_CPT;
      next = {
        tab, query, source: 'common-list',
        results: localCodes.filter(c => c.code.toLowerCase().includes(needle) || c.description.toLowerCase().includes(needle)),
      };
    }
    if (request !== sequence.current) return;
    setSearch(next);
    setIsLoading(false);
  };

  const changeTab = (tab: string) => {
    // Results belong to the code set they were searched in.
    sequence.current += 1;
    setIsLoading(false);
    setSearch(null);
    setActiveTab(tab);
  };

  const copyToClipboard = async (code: string, description: string) => {
    try {
      await navigator.clipboard.writeText(`${code} - ${description}`);
      toast.success("Copied to clipboard");
    } catch {
      toast.error("Could not copy. Select the code and copy it manually.");
    }
  };

  const renderTab = (tab: 'icd10' | 'cpt', label: string, common: CodeResult[]) => {
    const current = search && search.tab === tab ? search : null;
    const rows = current ? current.results : common;
    return (
      <TabsContent value={tab} className="flex-1 overflow-hidden mt-0">
        <Card className="h-full flex flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-lg flex items-center gap-2">
              <FileCode className="w-5 h-5 text-primary" />
              {current ? `Search Results (${rows.length})` : `Common ${label} Codes`}
            </CardTitle>
            {current?.source === 'ai' && (
              <p className="text-xs text-muted-foreground">AI-suggested codes. Verify each one against the official code set before billing or charting.</p>
            )}
            {current?.source === 'common-list' && (
              <p role="status" className="text-xs text-destructive">Code search is unavailable right now. Showing matches from the common {label} list only.</p>
            )}
          </CardHeader>
          <CardContent className="flex-1 overflow-y-auto">
            {current && rows.length === 0 ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                No {label} codes match “{current.query}”. Try a different term or the code itself.
              </p>
            ) : (
              <div className="space-y-2">
                {rows.map((code) => (
                  <div
                    key={code.code}
                    className="flex items-center justify-between gap-2 p-3 rounded-lg border border-border hover:bg-accent/50 transition-colors group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Badge variant={tab === 'icd10' ? 'outline' : 'secondary'} className="font-mono shrink-0">
                        {code.code}
                      </Badge>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground break-words">{code.description}</p>
                        {code.category && (
                          <p className="text-xs text-muted-foreground">{code.category}</p>
                        )}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Copy ${code.code}`}
                      // Always visible on touch screens, which have no hover.
                      className="shrink-0 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 transition-opacity"
                      onClick={() => void copyToClipboard(code.code, code.description)}
                    >
                      <Copy className="w-4 h-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>
    );
  };

  return (
    <div className="flex-1 flex flex-col p-4 sm:p-6 overflow-hidden">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground">
          {billsCpt ? `${diagnosisSystem} / CPT Code Lookup` : `${diagnosisSystem} Code Lookup`}
        </h1>
        <p className="text-muted-foreground">
          {billsCpt ? "Search for diagnosis and procedure codes" : "Search for diagnosis codes"}
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={changeTab} className="flex-1 flex flex-col min-h-0">
        <TabsList className="mb-4 w-full sm:w-fit">
          <TabsTrigger value="icd10" className="flex-1 sm:flex-none">{diagnosisSystem}<span className="hidden sm:inline">&nbsp;Diagnosis Codes</span></TabsTrigger>
          {billsCpt && <TabsTrigger value="cpt" className="flex-1 sm:flex-none">CPT<span className="hidden sm:inline">&nbsp;Procedure Codes</span></TabsTrigger>}
        </TabsList>

        {/* Search */}
        <div className="flex gap-2 mb-4">
          <div className="relative flex-1 min-w-0 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              aria-label={activeTab === 'icd10' ? `Search ${diagnosisSystem} codes` : "Search CPT codes"}
              placeholder={activeTab === 'icd10' ? "Search by condition or code..." : "Search by procedure or code..."}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !isLoading) void handleSearch(); }}
              className="pl-10"
            />
          </div>
          <Button variant="medical" onClick={() => void handleSearch()} disabled={isLoading}>
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Search
          </Button>
        </div>

        {renderTab('icd10', diagnosisSystem, COMMON_ICD10)}
        {billsCpt && renderTab('cpt', 'CPT', COMMON_CPT)}
      </Tabs>
    </div>
  );
}