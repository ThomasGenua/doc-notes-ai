import { useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, Pill, Search } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, apiPost } from "@/lib/api/client";
import { OntarioDrugCoverage } from './OntarioDrugCoverage';
import { MedicationListInteractionPanel } from './MedicationListInteractionPanel';

interface CanadianDrugProduct {
  detailsLoaded?: boolean;
  drugCode: number;
  din: string | null;
  brandName: string | null;
  descriptor: string | null;
  drugClass: string | null;
  company: string | null;
  ingredients: Array<{ name: string | null; strength: string | number | null; strengthUnit: string | null }>;
  statuses: string[];
  routes: string[];
}

interface CanadianDrugResult {
  partial?: boolean;
  query: string;
  source: string;
  sourceUrl: string;
  products: CanadianDrugProduct[];
}

export function DrugInteractionView() {
  const [query, setQuery] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<CanadianDrugResult | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [loadingDetails, setLoadingDetails] = useState<number | null>(null);
  const searchSequence = useRef(0);
  useEffect(() => () => { searchSequence.current += 1; }, []);

  const loadDetails = async (drugCode: number) => {
    const sequence = searchSequence.current;
    setLoadingDetails(drugCode); setDetailsError(null);
    const { data, error } = await apiPost<Partial<CanadianDrugProduct>>('/clinical/health-canada-drugs/details', { drugCode });
    if (sequence !== searchSequence.current) return;
    setLoadingDetails(null);
    if (error || !data) { setDetailsError('Product details could not be loaded. Retry the product below.'); return; }
    setResult(current => current ? { ...current, products: current.products.map(product => product.drugCode === drugCode ? { ...product, ...data } : product) } : current);
  };

  const searchCanada = async () => {
    const value = query.trim();
    if (value.length < 2) {
      toast.error("Enter a drug, brand, generic ingredient, or DIN");
      return;
    }
    setIsLoading(true);
    const sequence = ++searchSequence.current;
    setSearchError(null); setDetailsError(null); setLoadingDetails(null);
    setResult(null);
    const { data, error } = await api.functions.invoke("health-canada-drug-search", {
      body: { query: value },
    });
    if (sequence !== searchSequence.current) return;
    setIsLoading(false);
    if (error) {
      setSearchError(error.message || "Health Canada drug information is unavailable");
      return;
    }
    setResult(data as CanadianDrugResult);
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground">Drug Checker</h1>
        <p className="text-muted-foreground">
          Look up drug products approved or marketed in Canada using Health Canada&apos;s official database.
        </p>
      </div>

      <div className="mx-auto w-full max-w-5xl space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Pill className="h-5 w-5 text-primary" />
              Canadian drug information
            </CardTitle>
            <CardDescription>Search by brand name, generic ingredient, or Drug Identification Number (DIN).</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              <Label htmlFor="drug-search">Drug information</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="drug-search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !isLoading) void searchCanada();
                  }}
                  placeholder="e.g. amoxicillin, Tylenol, or a DIN"
                />
                <Button variant="medical" className="sm:min-w-40" onClick={() => void searchCanada()} disabled={isLoading}>
                  {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
                  Search Canada
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Only the drug search term is sent to Health Canada. No patient details are included.
              </p>
            </div>
          </CardContent>
        </Card>

        {isLoading && <p role="status">Searching Canadian product records… Product details load separately.</p>}
        {searchError && <p role="alert" className="text-destructive">{searchError} Use Search Canada to retry.</p>}
        {result?.partial && <p role="status">Some sources did not respond. These matches may be incomplete; retry before concluding there is no match.</p>}
        {detailsError && <p role="alert" className="text-destructive">{detailsError}</p>}

        {result && (
          <Card>
            <CardHeader className="flex-row items-start justify-between gap-4">
              <div>
                <CardTitle>Canadian product matches</CardTitle>
                <CardDescription>{result.products.length} result{result.products.length === 1 ? "" : "s"} for “{result.query}”</CardDescription>
              </div>
              <Button variant="outline" size="sm" asChild>
                <a href={result.sourceUrl} target="_blank" rel="noreferrer">
                  Health Canada <ExternalLink className="ml-2 h-3.5 w-3.5" />
                </a>
              </Button>
            </CardHeader>
            <CardContent>
              {result.products.length === 0 ? (
                <div className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">
                  No matching Health Canada product records were found. Try a brand name or active ingredient.
                </div>
              ) : (
                <div className="space-y-3">
                  {result.products.map((product) => (
                    <div key={product.drugCode} className="rounded-xl border border-border p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h2 className="font-semibold text-foreground">{product.brandName || "Unnamed product"}</h2>
                          <p className="text-sm text-muted-foreground">{product.company || "Company not listed"}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {product.din && <Badge variant="outline">DIN {product.din}</Badge>}
                          {product.statuses.map((status) => <Badge key={status} variant={status === "Marketed" ? "default" : "secondary"}>{status}</Badge>)}
                        </div>
                      </div>
                      {product.detailsLoaded === false ? <div className="mt-4 space-y-2">
                        <p className="text-sm text-muted-foreground">Ingredients, status and route have not been loaded.</p>
                        <Button variant="outline" disabled={loadingDetails !== null} onClick={() => void loadDetails(product.drugCode)}>
                          {loadingDetails === product.drugCode ? 'Loading details…' : 'Load product details'}
                        </Button>
                      </div> : <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                        <div>
                          <dt className="text-muted-foreground">Active ingredient</dt>
                          <dd className="mt-1 font-medium">
                            {product.ingredients.length
                              ? product.ingredients.map((ingredient) => [ingredient.name, ingredient.strength, ingredient.strengthUnit].filter(Boolean).join(" ")).join(", ")
                              : "Not listed"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Route</dt>
                          <dd className="mt-1 font-medium">{product.routes.join(", ") || "Not listed"}</dd>
                        </div>
                        {(product.drugClass || product.descriptor) && (
                          <div className="sm:col-span-2">
                            <dt className="text-muted-foreground">Product details</dt>
                            <dd className="mt-1 font-medium">{[product.drugClass, product.descriptor].filter(Boolean).join(" · ")}</dd>
                          </div>
                        )}
                      </dl>}
                      {product.din && /^\d{8}$/.test(product.din) && <OntarioDrugCoverage key={product.din} productDin={product.din}/>}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <MedicationListInteractionPanel />

        <div className="rounded-lg border border-border bg-muted/40 p-4 text-xs text-muted-foreground">
          Health Canada&apos;s Drug Product Database confirms regulatory product records; it does not provide patient-specific treatment advice.
          The medication-list check reports only what the licensed interaction source returns, plus duplicate ingredients and DINs in the list itself.
          When no licence is configured it says so and shows no interaction pairs; an empty result never means a combination is safe.
          Verify prescribing details, contraindications and provincial formulary coverage before use. This is not a prescribing mandate.
          Product details may be cached for up to 15 minutes.
        </div>
      </div>
    </div>
  );
}
