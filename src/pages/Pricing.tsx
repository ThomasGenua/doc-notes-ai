import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicSiteUrl } from '@/lib/publicSite';

export default function Pricing() {
  const { language } = useLanguage(); const fr = language === 'fr';
  return <PublicShell><Helmet><title>Pricing — GPTDoc</title><link rel="canonical" href={publicSiteUrl('/pricing')} /></Helmet>
    <main className="mx-auto max-w-3xl px-6 py-20">
      <h1 className="text-4xl font-bold">{fr ? 'Tarifs' : 'Pricing'}</h1>
      <h2 className="mt-8 text-2xl">{fr ? 'Professionnel' : 'Professional'}</h2>
      <p className="mt-4 text-xl">{fr ? '50 $ CAD/mois ou 500 $ CAD/an' : 'CAD $50/month or $500/year'}</p>
      <p className="mt-6">{fr ? 'Les fonctions cliniques payantes nécessitent un abonnement actif. Aucun forfait gratuit ni essai gratuit. Le délai administratif de vérification du permis visé de cinq jours n’accorde pas d’accès gratuit et ne suspend pas automatiquement un compte en attente.' : 'Paid clinical features require an active subscription. No free plan or free trial. The five-day administrative licence-verification target does not grant free access or automatically suspend a pending account.'}</p>
      <p className="mt-4">{fr ? 'Les limites du forfait, les taxes et les conditions applicables sont affichées avant le paiement. Les fonctions d’IA dépendent de la configuration du service et du consentement.' : 'Plan limits, applicable taxes and purchase terms are shown before payment. AI features depend on service configuration and consent.'}</p>
      <Link className="mt-8 inline-block text-primary underline" to="/auth?mode=signup">{fr ? 'Créer un compte' : 'Create an account'}</Link>
    </main></PublicShell>;
}
