import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import { LanguageToggle } from "@/components/LanguageToggle";
import { publicSiteUrl } from "@/lib/publicSite";
import { DoctorSearch } from "@/components/findcare/DoctorSearch";

/**
 * The one public, unauthenticated page in the app. Everything else here is
 * behind a sign-in — the clinician app, and the patient portal, which is
 * scoped to a patient of a specific clinician's practice. This page is a
 * directory: clinicians who opted in, and a link to the provincial registry.
 *
 * It does not check symptoms. The checker component and route still exist,
 * and they stay off until a regulatory assessment says a public condition
 * list may be offered. Turning on clinical AI for a signed-in clinician
 * must not put that list on this page.
 */
const FindCare = () => {
  const { t, language } = useLanguage();
  const isFr = language === "fr";

  return (
    <>
      <Helmet>
        <title>{isFr ? "Trouver un médecin — GPTDoc" : "Find a doctor — GPTDoc"}</title>
        <meta
          name="description"
          content={
            isFr
              ? "Annuaire public, sans compte, des médecins qui ont choisi d’y figurer, et lien vers le registre de votre province."
              : "A free, no-account directory of physicians who opted in, plus a link to your provincial registry."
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

          <DoctorSearch prefilledSpecialty="" />
        </main>
      </div>
    </>
  );
};

export default FindCare;
