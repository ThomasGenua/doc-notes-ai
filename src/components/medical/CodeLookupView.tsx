import { WorkspaceTitle } from "./WorkspaceTitle";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Search, Copy, FileCode, Loader2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { toast } from "sonner";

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

export function CodeLookupView() {
  const [searchTerm, setSearchTerm] = useState("");
  const [results, setResults] = useState<CodeResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState("icd10");

  const handleSearch = async () => {
    if (!searchTerm.trim()) return;
    
    setIsLoading(true);
    try {
      const { data, error } = await api.functions.invoke('icd-lookup', {
        body: { query: searchTerm, type: activeTab },
      });

      if (error) throw error;
      
      if (data?.results) {
        setResults(data.results);
      }
    } catch (error) {
      console.error('Code lookup error:', error);
      // Fallback to local search
      const localCodes = activeTab === 'icd10' ? COMMON_ICD10 : COMMON_CPT;
      const filtered = localCodes.filter(
        c => c.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
             c.description.toLowerCase().includes(searchTerm.toLowerCase())
      );
      setResults(filtered);
    }
    setIsLoading(false);
  };

  const copyToClipboard = (code: string, description: string) => {
    navigator.clipboard.writeText(`${code} - ${description}`);
    toast.success("Copied to clipboard");
  };

  const displayResults = results.length > 0 ? results : (activeTab === 'icd10' ? COMMON_ICD10 : COMMON_CPT);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 md:p-6">
      {/* Header */}
      <div className="mb-6">
        <WorkspaceTitle icon={FileCode} tone="tone-sun" title="ICD-10 / CPT Code Lookup" description="Suggested codes - verify before billing" />
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 flex flex-col">
        <TabsList className="mb-4 h-auto w-fit flex-wrap">
          <TabsTrigger value="icd10">ICD-10 Diagnosis Codes</TabsTrigger>
          <TabsTrigger value="cpt">CPT Procedure Codes</TabsTrigger>
        </TabsList>

        {/* Search */}
        <div className="flex gap-2 mb-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder={activeTab === 'icd10' ? "Search by condition or code..." : "Search by procedure or code..."}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
              className="pl-10"
            />
          </div>
          <Button variant="medical" onClick={handleSearch} disabled={isLoading}>
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Search
          </Button>
        </div>

        <TabsContent value="icd10" className="flex-1 overflow-hidden mt-0">
          <Card className="h-full flex flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-lg flex items-center gap-2">
                <FileCode className="w-5 h-5 text-primary" />
                {results.length > 0 ? `Search Results (${results.length})` : 'Common ICD-10 Codes'}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex-1 overflow-y-auto">
              <div className="space-y-2">
                {displayResults.map((code) => (
                  <div
                    key={code.code}
                    className="flex items-center justify-between p-3 rounded-lg border border-border hover:bg-accent/50 transition-colors group"
                  >
                    <div className="flex items-center gap-3">
                      <Badge variant="outline" className="font-mono">
                        {code.code}
                      </Badge>
                      <div>
                        <p className="text-sm font-medium text-foreground">{code.description}</p>
                        {code.category && (
                          <p className="text-xs text-muted-foreground">{code.category}</p>
                        )}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="shrink-0 text-muted-foreground hover:text-primary"
                      aria-label={`Copy ${code.code}`}
                      onClick={() => copyToClipboard(code.code, code.description)}
                    >
                      <Copy className="w-4 h-4" />
                    </Button>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="cpt" className="flex-1 overflow-hidden mt-0">
          <Card className="h-full flex flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-lg flex items-center gap-2">
                <FileCode className="w-5 h-5 text-primary" />
                {results.length > 0 ? `Search Results (${results.length})` : 'Common CPT Codes'}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex-1 overflow-y-auto">
              <div className="space-y-2">
                {displayResults.map((code) => (
                  <div
                    key={code.code}
                    className="flex items-center justify-between p-3 rounded-lg border border-border hover:bg-accent/50 transition-colors group"
                  >
                    <div className="flex items-center gap-3">
                      <Badge variant="secondary" className="font-mono">
                        {code.code}
                      </Badge>
                      <div>
                        <p className="text-sm font-medium text-foreground">{code.description}</p>
                        {code.category && (
                          <p className="text-xs text-muted-foreground">{code.category}</p>
                        )}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="shrink-0 text-muted-foreground hover:text-primary"
                      aria-label={`Copy ${code.code}`}
                      onClick={() => copyToClipboard(code.code, code.description)}
                    >
                      <Copy className="w-4 h-4" />
                    </Button>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
