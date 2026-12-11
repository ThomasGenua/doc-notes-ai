import { useState, type ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import { ArrowRight, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Brand } from "@/components/Brand";
import { LanguageToggle } from "@/components/LanguageToggle";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useLanguage } from "@/hooks/useLanguage";

export function PublicShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { language } = useLanguage();
  const fr = language === "fr";
  const links = [
    { to: "/features", label: fr ? "Fonctionnalités" : "Features" },
    { to: "/how-it-works", label: fr ? "Fonctionnement" : "How it works" },
    { to: "/faq", label: "FAQ" },
  ];

  return (
    <div className="public-shell min-h-dvh bg-background text-foreground">
      <header className="public-header sticky top-0 z-40 border-b border-border/70 bg-background/95 backdrop-blur-xl">
        <div className="site-width flex min-h-[4.5rem] items-center justify-between gap-3">
          <Link to="/" className="inline-flex min-h-11 min-w-0 items-center rounded-xl" onClick={() => setOpen(false)} aria-label="GPTDoc home">
            <Brand className="max-w-full [&_img]:max-w-full" />
          </Link>
          <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary navigation">
            {links.map(item => <NavLink key={item.to} to={item.to} className="site-nav-link">{item.label}</NavLink>)}
          </nav>
          <div className="hidden items-center gap-1 lg:flex">
            <ThemeToggle /><LanguageToggle />
            <Button variant="ghost" asChild><Link to="/auth">{fr ? "Connexion" : "Sign in"}</Link></Button>
            <Button asChild><Link to="/auth?mode=signup">{fr ? "Créer un compte" : "Create account"}<ArrowRight /></Link></Button>
          </div>
          <div className="flex shrink-0 items-center gap-1 lg:hidden">
            <ThemeToggle /><LanguageToggle />
            <Button type="button" variant="outline" size="icon" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open} aria-controls="public-menu">
              {open ? <X /> : <Menu />}
            </Button>
          </div>
        </div>
        {open && (
          <div id="public-menu" className="site-width border-t pb-4 pt-2 lg:hidden">
            {links.map(item => <NavLink key={item.to} to={item.to} onClick={() => setOpen(false)} className="site-nav-link flex">{item.label}</NavLink>)}
            <div className="mt-2 grid grid-cols-2 gap-2 border-t pt-3">
              <Button variant="outline" asChild><Link to="/auth">{fr ? "Connexion" : "Sign in"}</Link></Button>
              <Button asChild><Link to="/auth?mode=signup">{fr ? "S’inscrire" : "Sign up"}</Link></Button>
            </div>
          </div>
        )}
      </header>
      {children}
      <footer className="border-t border-border bg-card">
        <div className="site-width grid gap-x-8 gap-y-7 py-12 sm:grid-cols-[2fr_1fr_1fr]">
          <div>
            <Brand />
            <p className="mt-4 max-w-xs text-sm leading-6 text-muted-foreground">{fr ? "Un espace clinique mobile pour les médecins au Canada, au Royaume-Uni et aux États-Unis." : "A mobile clinical workspace for doctors in Canada, the UK, and the US."}</p>
          </div>
          <div className="footer-links">
            <h2>{fr ? "Produit" : "Product"}</h2>
            {links.map(item => <Link key={item.to} to={item.to}>{item.label}</Link>)}
          </div>
          <div className="footer-links">
            <h2>{fr ? "Légal" : "Legal"}</h2>
            <Link to="/privacy">{fr ? "Confidentialité" : "Privacy"}</Link>
            <Link to="/terms">{fr ? "Conditions" : "Terms"}</Link>
          </div>
        </div>
        <div className="site-width flex flex-wrap justify-between gap-x-6 gap-y-2 border-t py-6 text-xs leading-5 text-muted-foreground">
          <p>{fr
            ? <>Les fonctions d’IA de GPTDoc s’appuient sur le moteur d’IA clinique de GPTDoc. Hébergé et exploité au Canada. Certains traitements d’IA ont lieu à l’extérieur du Canada; voir notre <Link to="/privacy" className="underline">politique de confidentialité</Link>.</>
            : <>GPTDoc's AI features are powered by GPTDoc's clinical AI engine. Hosted and operated in Canada. Some AI processing takes place outside Canada; see our <Link to="/privacy" className="underline">Privacy Policy</Link>.</>}</p>
          <p>© {new Date().getFullYear()} GPTDoc.</p>
        </div>
      </footer>
    </div>
  );
}
