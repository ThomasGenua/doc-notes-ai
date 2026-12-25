import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { httpHref } from "@/lib/htmlEscape";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ExternalLink, Loader2, MapPin, Search } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import { canSearchDoctors, searchDoctors, type DoctorListing } from "@/lib/findCare";
import { PROVINCIAL_REGISTRIES, registryFor } from "@/lib/provincialRegistries";

interface Props {
  /** Set from the symptom checker's "find a [specialty] near you" handoff. */
  prefilledSpecialty: string;
}

const emptyFilters = { city: "", region: "", specialty: "", acceptingOnly: false };
type SearchState = "idle" | "loading" | "failed" | DoctorListing[];

export function DoctorSearch({ prefilledSpecialty }: Props) {
  const { t, language } = useLanguage();
  const [filters, setFilters] = useState({ ...emptyFilters, specialty: prefilledSpecialty });
  const { city, region, specialty, acceptingOnly } = filters;
  const [results, setResults] = useState<SearchState>("idle");
  const request = useRef<AbortController | null>(null);
  const loading = results === "loading";
  const cityInput = useRef<HTMLInputElement>(null);

  // A registry link updates immediately. A listing for the last search must
  // never appear beside it, even if the old request finishes after the edit.
  const edit = (change: Partial<typeof emptyFilters>) => {
    request.current?.abort();
    setResults("idle");
    setFilters(previous => ({ ...previous, ...change }));
  };
  useEffect(() => () => request.current?.abort(), []);

  // A handoff from the symptom checker should fill the field, not run the
  // search on its own — the user still has to press Search, so nothing here
  // fires a network request the person did not ask for.
  useEffect(() => {
    if (prefilledSpecialty) edit({ specialty: prefilledSpecialty });
  }, [prefilledSpecialty]);

  const canSearch = canSearchDoctors({ city, region, specialty });

  const submit = async () => {
    if (!canSearch || loading) return;
    const controller = new AbortController();
    request.current = controller;
    setResults("loading");
    try {
      const doctors = await searchDoctors({
        city: city.trim() || undefined,
        region: region || undefined,
        specialty: specialty.trim() || undefined,
        acceptingOnly,
      }, controller.signal);
      if (!controller.signal.aborted) setResults(doctors);
    } catch {
      if (!controller.signal.aborted) setResults("failed");
    }
  };

  const registry = registryFor(region);

  return (
    <Card id="find-a-doctor" data-testid="doctor-search">
      <CardHeader>
        <CardTitle>{t("findcare.doctors.heading")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <form role="search" className="space-y-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label htmlFor="doctors-city">{t("findcare.doctors.city")}</Label>
              <Input ref={cityInput} id="doctors-city" value={city} onChange={(e) => edit({ city: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="doctors-region">{t("findcare.doctors.region")}</Label>
              <Select value={region || "all"} onValueChange={value => edit({ region: value === "all" ? "" : value })}>
                <SelectTrigger id="doctors-region"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("findcare.doctors.anyRegion")}</SelectItem>
                  {PROVINCIAL_REGISTRIES.map((r) => (
                    <SelectItem key={r.code} value={r.code}>
                      {language === "fr" ? r.nameFr : r.nameEn}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="doctors-specialty">{t("findcare.doctors.specialty")}</Label>
              <Input id="doctors-specialty" value={specialty} onChange={(e) => edit({ specialty: e.target.value })} />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={acceptingOnly} onCheckedChange={(v) => edit({ acceptingOnly: v === true })} />
            {t("findcare.doctors.acceptingOnly")}
          </label>

          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!canSearch || loading}>
              {loading ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />{t("findcare.doctors.searching")}</>
              ) : (
                <><Search className="w-4 h-4 mr-2" />{t("findcare.doctors.submit")}</>
              )}
            </Button>
            <Button type="button" variant="outline" disabled={!city && !region && !specialty && !acceptingOnly}
              onClick={() => { edit(emptyFilters); cityInput.current?.focus(); }}>
              {t("findcare.doctors.clear")}
            </Button>
          </div>

          {!canSearch && (
            <p className="text-xs text-muted-foreground">{t("findcare.doctors.needsFilter")}</p>
          )}
        </form>

        {results === "failed" && (
          <Alert variant="destructive">
            <AlertDescription>{t("findcare.doctors.error")}</AlertDescription>
          </Alert>
        )}

        {Array.isArray(results) && (
          <div className="space-y-3 break-words" data-testid="doctor-results">
            <p role="status" className="text-sm text-muted-foreground">
              {results.length === 0 ? t("findcare.doctors.noResults")
                : results.length === 50 ? t("findcare.doctors.limit")
                : `${t("findcare.doctors.matches")} (${results.length})`}
            </p>
            {results.map((doctor, index) => (
              <div key={index} className="border rounded-lg p-3 space-y-1">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="font-medium">{doctor.display_name}</span>
                  <Badge variant={doctor.accepting_new_patients ? "default" : "secondary"}>
                    {doctor.accepting_new_patients
                      ? t("findcare.doctors.acceptingBadge")
                      : t("findcare.doctors.notAcceptingBadge")}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground">{doctor.specialty}</p>
                <p className="text-sm text-muted-foreground flex items-center gap-1">
                  <MapPin className="w-3 h-3" />{doctor.city}, {doctor.region}
                </p>
                {doctor.bio && <p className="text-sm">{doctor.bio}</p>}
                {httpHref(doctor.contact_url) && (
                  <a
                    href={httpHref(doctor.contact_url)}
                    aria-label={`${t("findcare.doctors.contact")} ${doctor.display_name}`}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
                  >
                    {t("findcare.doctors.contact")}<ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            ))}

          </div>
        )}

        <div className="border-t pt-4 space-y-2" data-testid="registry-fallback">
          <h4 className="text-sm font-medium">{t("findcare.doctors.registryFallback.title")}</h4>
          <p className="text-xs text-muted-foreground">{t("findcare.doctors.registryFallback.body")}</p>
          {registry ? (
            <div className="text-sm space-y-1">
              <a
                href={registry.collegeUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                {language === "fr" ? registry.collegeNameFr : registry.collegeNameEn}
                <ExternalLink className="w-3 h-3" />
              </a>
              {registry.healthLine && (
                <p className="text-muted-foreground">
                  {t("findcare.doctors.healthLine")} {registry.healthLine.label}
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t("findcare.doctors.registryFallback.selectRegion")}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
