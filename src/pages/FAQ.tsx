import { Helmet } from 'react-helmet-async';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicSiteUrl } from '@/lib/publicSite';
import { useTrialOffer } from '@/hooks/useTrialOffer';

export default function FAQ() {
  const { language } = useLanguage();
  const fr = language === 'fr';
  // A server setting, zero where no free notes are offered; said only once known.
  const freeNotes = useTrialOffer();
  const items = fr ? [
    ['À qui s’adresse GPTDoc?', 'D’abord aux cliniciens indépendants en Ontario qui souhaitent préparer et réviser leurs notes.'],
    ['GPTDoc remplace-t-il mon DME?', 'Non. GPTDoc prépare et organise votre travail clinique; votre DME demeure le dossier officiel.'],
    ['Comment fonctionne la période de vérification?', 'La vérification du permis vise un délai de cinq jours. Ce délai administratif n’est pas un essai gratuit : les fonctions cliniques payantes nécessitent un abonnement actif.'],
    ['Que se passe-t-il si ma vérification n’est pas terminée?', 'Une vérification en attente ne suspend pas automatiquement votre accès après cinq jours. Un compte peut être suspendu après examen; communiquez avec nous pour connaître son statut.'],
    ['Quels sont les forfaits?', 'GPTDoc propose Professionnel mensuel à 50 $ CAD/mois et annuel à 500 $ CAD/an. Tous les prix sont en dollars canadiens. ' + (freeNotes ? `Un nouveau compte peut rédiger ses ${freeNotes} premières notes gratuitement, sans carte. ` : '') + 'Il n\'y a pas de forfait gratuit permanent.'],
    ['Mes renseignements professionnels sont-ils confidentiels?', 'Oui. Ils servent uniquement à établir votre admissibilité et à protéger l’accès au service; ils ne sont pas vendus ni utilisés à d’autres fins.'],
  ] : [
    ['Who is GPTDoc for?', 'Independent clinicians in Ontario who want help preparing and reviewing their notes.'],
    ['Does GPTDoc replace my EMR?', 'No. GPTDoc prepares and organizes clinical work; your EMR remains the official system of record.'],
    ['How does professional verification work?', 'Licence verification has a five-day administrative target. This is not a free trial: paid clinical features require an active subscription.'],
    ['What if verification is not complete?', 'Pending verification does not automatically stop access after five days. Accounts may be suspended following review; contact us if you need a status update.'],
    ['What plans are available?', 'GPTDoc offers Professional Monthly at CAD $50/month and Professional Annual at CAD $500/year. All prices are in Canadian dollars. ' + (freeNotes ? `A new account can write its first ${freeNotes} notes free, with no card. ` : '') + 'There is no ongoing free plan.'],
    ['Is my professional information confidential?', 'Yes. It is used only to establish eligibility and protect service access; it is never sold or used for unrelated purposes.'],
  ];
  return <PublicShell><Helmet><title>FAQ — GPTDoc</title><link rel="canonical" href={publicSiteUrl('/faq')} /></Helmet><main className="px-4 py-20 sm:px-6"><div className="mx-auto max-w-3xl"><p className="text-sm font-semibold uppercase tracking-[.18em] text-primary">FAQ</p><h1 className="mt-3 text-4xl font-bold">{fr ? 'Questions fréquentes' : 'Frequently asked questions'}</h1><p className="mt-4 text-muted-foreground">{fr ? 'Réponses claires sur le produit, la vérification et les tarifs.' : 'Straight answers about the product, verification, and pricing.'}</p><Accordion type="single" collapsible className="mt-10 space-y-3">{items.map(([q,a],i)=><AccordionItem key={q} value={`q-${i}`} className="rounded-xl border border-border bg-card px-5"><AccordionTrigger className="text-left">{q}</AccordionTrigger><AccordionContent forceMount className="leading-6 text-muted-foreground data-[state=closed]:hidden">{a}</AccordionContent></AccordionItem>)}</Accordion></div></main></PublicShell>;
}
