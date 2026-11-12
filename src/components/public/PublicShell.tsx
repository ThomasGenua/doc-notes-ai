import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Menu, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LanguageToggle } from '@/components/LanguageToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import { useLanguage } from '@/hooks/useLanguage';
import logoUrl from '@/assets/gptdoc-logo.png';

export function PublicShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { language } = useLanguage();
  const fr = language === 'fr';
  const { pathname, hash } = useLocation();
  useEffect(() => {
    // A public page should start at its heading, not the previous page's scroll.
    // Leave explicit anchors to the browser. No clinical routes use this shell.
    if (!hash) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname, hash]);
  const links = [
    { to: '/features', label: fr ? 'Fonctionnalités' : 'Features' },
    { to: '/how-it-works', label: fr ? 'Fonctionnement' : 'How it works' },
    { to: '/faq', label: 'FAQ' },
    { to: '/pricing', label: fr ? 'Tarifs' : 'Pricing' },
  ];
  return <div className="min-h-dvh bg-background text-foreground">
    <header className="sticky top-0 z-50 border-b border-border bg-background/90 backdrop-blur-xl pt-safe">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link to="/" className="flex items-center" onClick={() => setOpen(false)} aria-label="GPTDoc home"><img src={logoUrl} alt="GPTDoc" className="h-9 w-auto max-w-[145px] object-contain" /></Link>
        <nav className="hidden items-center gap-7 md:flex" aria-label="Primary navigation">{links.map(item => <Link key={item.to} to={item.to} className="text-sm text-muted-foreground hover:text-foreground">{item.label}</Link>)}</nav>
        <div className="hidden items-center gap-2 md:flex"><ThemeToggle /><LanguageToggle /><Button variant="ghost" asChild><Link to="/auth">{fr ? 'Connexion' : 'Sign in'}</Link></Button><Button asChild><Link to="/auth?mode=signup">{fr ? 'Créer un compte' : 'Create account'}<ArrowRight className="ml-2 h-4 w-4" /></Link></Button></div>
        <div className="flex items-center gap-1 md:hidden"><ThemeToggle /><LanguageToggle /><button type="button" className="p-2" onClick={() => setOpen(!open)} aria-label="Menu">{open ? <X /> : <Menu />}</button></div>
      </div>
      {open && <div className="border-t border-border px-4 py-4 md:hidden">{links.map(item => <Link key={item.to} to={item.to} onClick={() => setOpen(false)} className="block py-3">{item.label}</Link>)}<div className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-4"><Button variant="outline" asChild><Link to="/auth">{fr ? 'Connexion' : 'Sign in'}</Link></Button><Button asChild><Link to="/auth?mode=signup">{fr ? 'S’inscrire' : 'Sign up'}</Link></Button></div></div>}
    </header>
    {children}
    <footer className="border-t border-border bg-card px-4 py-10"><div className="mx-auto grid max-w-7xl gap-8 sm:grid-cols-3"><div><img src={logoUrl} alt="GPTDoc" className="h-8 w-auto max-w-[130px] object-contain" /><p className="mt-3 max-w-sm text-sm text-muted-foreground">{fr ? 'Un compagnon de documentation pour cliniciens indépendants, d’abord en Ontario.' : 'An Ontario-first documentation companion for independent clinicians.'}</p></div><div className="space-y-2 text-sm"><div className="font-semibold">{fr ? 'Produit' : 'Product'}</div><Link className="block text-muted-foreground" to="/features">{fr ? 'Fonctionnalités' : 'Features'}</Link><Link className="block text-muted-foreground" to="/how-it-works">{fr ? 'Fonctionnement' : 'How it works'}</Link><Link className="block text-muted-foreground" to="/faq">FAQ</Link></div><div className="space-y-2 text-sm"><div className="font-semibold">{fr ? 'Légal' : 'Legal'}</div><Link className="block text-muted-foreground" to="/privacy">{fr ? 'Confidentialité' : 'Privacy'}</Link><Link className="block text-muted-foreground" to="/contact">{fr ? 'Nous joindre' : 'Contact us'}</Link><Link className="block text-muted-foreground" to="/terms">{fr ? 'Conditions' : 'Terms'}</Link></div></div><p className="mx-auto mt-8 max-w-7xl border-t border-border pt-6 text-xs text-muted-foreground">© {new Date().getFullYear()} GPTDoc.</p></footer>
  </div>;
}
