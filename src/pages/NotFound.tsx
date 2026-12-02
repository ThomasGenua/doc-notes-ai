import { Compass, ArrowLeft } from "lucide-react";
import { Brand } from "@/components/Brand";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/hooks/useLanguage";
import { useLocation } from "react-router-dom";
import { useEffect } from "react";
import { Helmet } from "react-helmet-async";

const NotFound = () => {
  const location = useLocation();
  const { language } = useLanguage();
  const fr = language === "fr";

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <>
      <Helmet>
        <title>Page not found — GPTDoc</title>
        <meta name="description" content="The page you requested was not found." />
        <meta name="robots" content="noindex, follow" />
      </Helmet>
      <main className="auth-canvas flex min-h-dvh items-center justify-center p-5">
        <div className="auth-panel w-full max-w-md text-center">
          <Brand className="mb-8" /><div className="empty-illustration"><Compass className="size-8" /></div>
          <h1 className="mb-4 font-display text-7xl font-extrabold">404</h1>
          <p className="mb-4 text-xl text-muted-foreground">{fr ? "Page introuvable" : "Oops! Page not found"}</p>
          <Button asChild><a href="/"><ArrowLeft />{fr ? "Retour à l’accueil" : "Return to Home"}</a></Button>
        </div>
      </main>
    </>
  );
};

export default NotFound;
