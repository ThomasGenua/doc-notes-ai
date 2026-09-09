import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, Loader2, Search } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import {
  checkSymptoms,
  type AgeRange,
  type Sex,
  type SymptomCheckResult,
  type Urgency,
} from "@/lib/findCare";

const AGE_RANGES: AgeRange[] = ["under_2", "2_12", "13_17", "18_39", "40_64", "65_plus"];
const AGE_RANGE_LABELS: Record<AgeRange, string> = {
  under_2: "0–1",
  "2_12": "2–12",
  "13_17": "13–17",
  "18_39": "18–39",
  "40_64": "40–64",
  "65_plus": "65+",
};
const SEXES: Sex[] = ["female", "male", "intersex", "prefer_not_to_say"];
const SEX_LABELS: Record<Sex, { en: string; fr: string }> = {
  female: { en: "Female", fr: "Féminin" },
  male: { en: "Male", fr: "Masculin" },
  intersex: { en: "Intersex", fr: "Intersexe" },
  prefer_not_to_say: { en: "Prefer not to say", fr: "Préfère ne pas dire" },
};

const URGENCY_STYLE: Record<Urgency, string> = {
  emergency: "bg-destructive text-destructive-foreground",
  urgent: "bg-amber-500 text-white",
  routine: "bg-blue-500 text-white",
  self_care: "bg-green-600 text-white",
};

interface Props {
  /** Lifted so the doctor-search section below can be pre-filled from a result. */
  onSpecialtyFound: (specialty: string) => void;
}

export function SymptomChecker({ onSpecialtyFound }: Props) {
  const { t, language } = useLanguage();
  const [symptoms, setSymptoms] = useState("");
  const [ageRange, setAgeRange] = useState<AgeRange | "">("");
  const [sex, setSex] = useState<Sex | "">("");
  const [durationDays, setDurationDays] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SymptomCheckResult | null>(null);

  const submit = async () => {
    if (!symptoms.trim() || loading) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const parsedDuration = durationDays.trim() === "" ? undefined : Number(durationDays);
      const outcome = await checkSymptoms({
        symptoms: symptoms.trim(),
        ageRange: ageRange || undefined,
        sex: sex || undefined,
        durationDays:
          parsedDuration !== undefined && Number.isFinite(parsedDuration) ? parsedDuration : undefined,
        // This public service currently supports English/French only, matching
        // its existing UI fallback. Interface locale is not a clinical locale.
        language: language === 'fr' ? 'fr' : 'en',
      });
      setResult(outcome);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("findcare.checker.error"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card data-testid="symptom-checker">
      <CardHeader>
        <CardTitle>{t("findcare.checker.heading")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Textarea
          value={symptoms}
          onChange={(e) => setSymptoms(e.target.value)}
          placeholder={t("findcare.checker.placeholder")}
          rows={4}
          maxLength={2000}
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <Label htmlFor="checker-age-range">{t("findcare.checker.ageRange")}</Label>
            <Select value={ageRange} onValueChange={(v) => setAgeRange(v as AgeRange)}>
              <SelectTrigger id="checker-age-range"><SelectValue /></SelectTrigger>
              <SelectContent>
                {AGE_RANGES.map((range) => (
                  <SelectItem key={range} value={range}>{AGE_RANGE_LABELS[range]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="checker-sex">{t("findcare.checker.sex")}</Label>
            <Select value={sex} onValueChange={(v) => setSex(v as Sex)}>
              <SelectTrigger id="checker-sex"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SEXES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {language === "fr" ? SEX_LABELS[value].fr : SEX_LABELS[value].en}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="checker-duration">{t("findcare.checker.duration")}</Label>
            <Input
              id="checker-duration"
              type="number"
              min={0}
              max={3650}
              value={durationDays}
              onChange={(e) => setDurationDays(e.target.value)}
            />
          </div>
        </div>

        <Button onClick={submit} disabled={!symptoms.trim() || loading} className="w-full sm:w-auto">
          {loading ? (
            <><Loader2 className="w-4 h-4 mr-2 animate-spin" />{t("findcare.checker.checking")}</>
          ) : (
            <><Search className="w-4 h-4 mr-2" />{t("findcare.checker.submit")}</>
          )}
        </Button>

        <p className="text-xs text-muted-foreground">{t("findcare.checker.disclaimer")}</p>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {result && <SymptomResult result={result} onSpecialtyFound={onSpecialtyFound} />}
      </CardContent>
    </Card>
  );
}

function SymptomResult({
  result,
  onSpecialtyFound,
}: {
  result: SymptomCheckResult;
  onSpecialtyFound: (specialty: string) => void;
}) {
  const { t } = useLanguage();

  if (result.urgency === "emergency") {
    return (
      <Alert variant="destructive" data-testid="symptom-result-emergency">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>{t("findcare.emergency.result.title")}</AlertTitle>
        <AlertDescription>{result.adviceText}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-4 border-t pt-4" data-testid="symptom-result">
      <Badge className={URGENCY_STYLE[result.urgency]}>{t(`findcare.urgency.${result.urgency}`)}</Badge>

      {result.possibleConditions.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium">{t("findcare.result.possibleConditions")}</h4>
          <ul className="space-y-2">
            {result.possibleConditions.map((condition) => (
              <li key={condition.name} className="text-sm">
                <span className="font-medium">{condition.name}</span>
                {" — "}
                <span className="text-muted-foreground">{condition.whyThisMightFit}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {result.redFlags.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-sm font-medium">{t("findcare.result.watchFor")}</h4>
          <ul className="list-disc list-inside text-sm text-muted-foreground">
            {result.redFlags.map((flag) => <li key={flag}>{flag}</li>)}
          </ul>
        </div>
      )}

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{t("findcare.result.advice")}</h4>
        <p className="text-sm text-muted-foreground">{result.adviceText}</p>
      </div>

      {result.recommendedSpecialty && (
        <Button variant="outline" onClick={() => onSpecialtyFound(result.recommendedSpecialty)}>
          {t("findcare.result.findSpecialty")} {result.recommendedSpecialty} {t("findcare.result.near.you")}
        </Button>
      )}
    </div>
  );
}
