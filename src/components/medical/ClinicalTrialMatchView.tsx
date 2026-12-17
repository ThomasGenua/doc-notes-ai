import { usePracticeJurisdiction } from '@/hooks/usePracticeJurisdiction';
import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { FlaskConical, ExternalLink, Loader2, Search } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";

interface PatientLite {
  id: string;
  name: string;
  dob?: string | null;
  gender?: string | null;
}

interface TrialHit {
  nctId: string;
  title: string;
  status: string;
  phase?: string;
  conditions: string[];
  locations: string[];
  briefSummary?: string;
}

function ageFromDob(dob?: string | null): number | undefined {
  if (!dob) return undefined;
  const d = new Date(dob);
  if (isNaN(d.getTime())) return undefined;
  const diff = Date.now() - d.getTime();
  return Math.floor(diff / (1000 * 60 * 60 * 24 * 365.25));
}

async function searchTrials(condition: string, age?: number, gender?: string): Promise<TrialHit[]> {
  // ClinicalTrials.gov API v2 - public, CORS-enabled
  const params = new URLSearchParams({
    "query.cond": condition,
    "filter.overallStatus": "RECRUITING",
    pageSize: "25",
    format: "json",
  });
  const res = await fetch(`https://clinicaltrials.gov/api/v2/studies?${params.toString()}`);
  if (!res.ok) throw new Error(`API error ${res.status}`);
  const json = await res.json();
  const studies = (json.studies || []) as any[];
  return studies
    .map((s) => {
      const ps = s.protocolSection || {};
      const ident = ps.identificationModule || {};
      const status = ps.statusModule || {};
      const cond = ps.conditionsModule || {};
      const design = ps.designModule || {};
      const elig = ps.eligibilityModule || {};
      const contacts = ps.contactsLocationsModule || {};
      const desc = ps.descriptionModule || {};

      // Crude eligibility filter
      const minAge = parseInt((elig.minimumAge || "0").split(" ")[0]) || 0;
      const maxAge = parseInt((elig.maximumAge || "200").split(" ")[0]) || 200;
      if (age !== undefined && (age < minAge || age > maxAge)) return null;
      const sex = (elig.sex || "ALL").toUpperCase();
      if (gender && sex !== "ALL" && sex !== gender.toUpperCase()) return null;

      return {
        nctId: ident.nctId || "",
        title: ident.briefTitle || "Untitled study",
        status: status.overallStatus || "",
        phase: (design.phases || []).join(", "),
        conditions: cond.conditions || [],
        locations: (contacts.locations || []).slice(0, 3).map((l: any) => [l.city, l.state, l.country].filter(Boolean).join(", ")),
        briefSummary: desc.briefSummary,
      } as TrialHit;
    })
    .filter((s): s is TrialHit => !!s && !!s.nctId);
}

export function ClinicalTrialMatchView() {
  const practice = usePracticeJurisdiction();
  const { user } = useAuth();
  const [patients, setPatients] = useState<PatientLite[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [problems, setProblems] = useState<string[]>([]);
  const [condition, setCondition] = useState("");
  const [results, setResults] = useState<TrialHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [patientMeta, setPatientMeta] = useState<{ age?: number; gender?: string }>({});

  useEffect(() => {
    (async () => {
      if (!user) return;
      const { data } = await api
        .from("patients")
        .select("id, first_name, last_name, date_of_birth, gender")
        .eq("physician_id", user.id)
        .order("last_name");
      setPatients(((data as any[]) || []).map(p => ({
        id: p.id,
        name: `${p.last_name}, ${p.first_name}`,
        dob: p.date_of_birth,
        gender: p.gender,
      })));
    })();
  }, [user]);

  async function onSelectPatient(id: string) {
    setSelected(id);
    setResults([]);
    const p = patients.find(x => x.id === id);
    if (!p) return;
    setPatientMeta({ age: ageFromDob(p.dob), gender: p.gender || undefined });
    const { data } = await api
      .from("patient_problems")
      .select("problem_name")
      .eq("patient_id", id)
      .eq("status", "active");
    const probs = ((data as any[]) || []).map(r => r.problem_name).filter(Boolean);
    setProblems(probs);
    if (probs[0]) setCondition(probs[0]);
  }

  async function runSearch() {
    if (!condition.trim()) return toast.error("Enter or select a condition");
    setLoading(true);
    try {
      const hits = await searchTrials(condition.trim(), patientMeta.age, patientMeta.gender);
      setResults(hits);
      if (hits.length === 0) toast.info("No recruiting trials matched");
    } catch (e) {
      toast.error(e.message || "Search failed");
    } finally {
      setLoading(false);
    }
  }

  if (practice.loading || practice.failed || practice.code === 'US') {
    return <p>External clinical trial searches are unavailable for this practice.</p>;
  }
  return (
    <div className="container mx-auto p-6 space-y-6">
      <div className="flex items-center gap-3">
        <FlaskConical className="w-7 h-7 text-primary" />
        <div>
          <h1 className="text-2xl font-bold">Clinical Trial Matching</h1>
          <p className="text-sm text-muted-foreground">
            Live search against ClinicalTrials.gov for recruiting studies that match a patient's active problems.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Match Criteria</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <Label>Patient</Label>
              <Select value={selected} onValueChange={onSelectPatient}>
                <SelectTrigger><SelectValue placeholder="Select patient (optional)" /></SelectTrigger>
                <SelectContent>
                  {patients.map(p => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selected && (
                <div className="text-xs text-muted-foreground mt-1">
                  {patientMeta.age !== undefined && `Age ${patientMeta.age}`}
                  {patientMeta.gender && ` · ${patientMeta.gender}`}
                </div>
              )}
            </div>
            <div>
              <Label>Condition</Label>
              <Input value={condition} onChange={e => setCondition(e.target.value)} placeholder="e.g. type 2 diabetes" />
            </div>
          </div>

          {problems.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {problems.map((p, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setCondition(p)}
                  className="text-xs px-2 py-1 rounded border hover:bg-accent"
                >
                  {p}
                </button>
              ))}
            </div>
          )}

          <Button onClick={runSearch} disabled={loading || !condition.trim()}>
            {loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Search className="w-4 h-4 mr-2" />}
            Find Matching Trials
          </Button>
        </CardContent>
      </Card>

      {results.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {results.length} Recruiting Trial{results.length !== 1 && "s"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {results.map(t => (
              <div key={t.nctId} className="p-3 rounded border space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <a
                      href={`https://clinicaltrials.gov/study/${t.nctId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium hover:underline text-sm flex items-center gap-1"
                    >
                      {t.title}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {t.nctId} · {t.status}{t.phase && ` · ${t.phase}`}
                    </div>
                  </div>
                </div>
                {t.conditions.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {t.conditions.slice(0, 6).map((c, i) => (
                      <Badge key={i} variant="outline" className="text-xs">{c}</Badge>
                    ))}
                  </div>
                )}
                {t.briefSummary && (
                  <p className="text-xs text-muted-foreground line-clamp-3">{t.briefSummary}</p>
                )}
                {t.locations.length > 0 && (
                  <div className="text-xs text-muted-foreground">
                    Sites: {t.locations.join(" · ")}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
