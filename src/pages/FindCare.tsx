import { useState } from "react";
import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import { LanguageToggle } from "@/components/LanguageToggle";
import { publicSiteUrl } from "@/lib/publicSite";
import { SymptomChecker } from "@/components/findcare/SymptomChecker";
import { DoctorSearch } from "@/components/findcare/DoctorSearch";

/**
 * The one public, unauthenticated page in the app. Everything else here is
 * behind a sign-in — the clinician app, and the patient portal, which is
 * scoped to a patient of a specific clinician's practice. This page is free
 * and open to anyone with no account, which is what "find a doctor near you"
 * has to mean for someone who does not have one yet.
 *
 * Two sections, deliberately chained: describing symptoms can surface a
 * recommended specialty, which hands off into the doctor search below —
 * pre-filling the field, never auto-running the search, so nothing here
 * makes a network call the visitor did not explicitly ask for.
 */
const FindCare = () => {
  const { t, language } = useLanguage();
  const isFr = language === "fr";
  const [handoffSpecialty, setHandoffSpecialty] = useState("");

  const handleSpecialtyFound = (specialty: string) => {
    setHandoffSpecialty(specialty);
    document.getElementById("find-a-doctor")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <>
      <Helmet>
        <title>{isFr ? "Vérifiez vos symptômes — GPTDoc" : "Check your symptoms — GPTDoc"}</title>
        <meta
          name="description"
          content={
            isFr
              ? "Outil gratuit et sans compte pour vérifier vos symptômes et trouver un médecin près de chez vous au Canada."
              : "A free, no-account tool to check your symptoms and find a doctor near you in Canada."
          }
        />
        <link rel="canonical" href={publicSiteUrl("/find-care")} />
      </Helmet>

      <div className="min-h-screen bg-background">
        <nav className="border-b border-border bg-background/80 backdrop-blur">
          <div className="max-w-3xl mx-auto px-4 py-4 flex items-center justify-between">
            <Button variant="ghost" size="sm" asChild>
              <Link to="/"><ArrowLeft className="w-4 h-4 mr-2" />{isFr ? "Retour" : "Back"}</Link>
            </Button>
            <LanguageToggle />
          </div>
        </nav>

        <main className="max-w-3xl mx-auto px-4 py-8 space-y-6">
          <div>
            <h1 className="text-2xl font-semibold">{t("findcare.title")}</h1>
            <p className="text-muted-foreground">{t("findcare.subtitle")}</p>
          </div>

          {/* Always visible, never dismissable, and above everything else on
              the page — this is the one message that must reach someone
              regardless of how far they got in the form. */}
          <Alert variant="destructive" data-testid="emergency-banner">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>{t("findcare.emergency.banner")}</AlertDescription>
          </Alert>

          <SymptomChecker onSpecialtyFound={handleSpecialtyFound} />
          <DoctorSearch prefilledSpecialty={handoffSpecialty} />
        </main>
      </div>
    </>
  );
};

export default FindCare;
