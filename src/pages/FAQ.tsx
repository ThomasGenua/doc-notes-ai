import { Helmet } from 'react-helmet-async';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicSiteUrl } from '@/lib/publicSite';

export default function FAQ() {
  const { language } = useLanguage();
  const fr = language === 'fr';
  const items = fr ? [
    ['À qui s’adresse GPTDoc?', 'Aux cliniciens indépendants de l’Ontario qui souhaitent de l’aide pour documenter les consultations.'],
    ['GPTDoc remplace-t-il mon DME?', 'Non. GPTDoc prépare et organise votre travail clinique; votre DME demeure le dossier officiel.'],
    ['Comment fonctionne la période de vérification?', 'La vérification professionnelle vise un délai de cinq jours. Elle est distincte du paiement : l’accès clinique exige un abonnement actif et l’inscription ne donne pas un essai gratuit de cinq jours.'],
    ['Que se passe-t-il si ma vérification n’est pas terminée?', 'Une vérification en attente ne suspend pas automatiquement un compte payant après cinq jours. Nous pouvons demander des renseignements supplémentaires; les comptes suspendus n’ont pas accès au service.'],
    ['Quels sont les forfaits?', 'GPTDoc propose Professionnel mensuel à 50 $ CAD/mois et annuel à 500 $ CAD/an. Tous les prix sont en dollars canadiens. Il n\'y a ni forfait gratuit ni essai.'],
    ['Mes renseignements professionnels sont-ils confidentiels?', 'Oui. Ils servent uniquement à établir votre admissibilité et à protéger l’accès au service; ils ne sont pas vendus ni utilisés à d’autres fins.'],
  ] : [
    ['Who is GPTDoc for?', 'Independent clinicians in Ontario who need help documenting visits.'],
    ['Does GPTDoc replace my EMR?', 'No. GPTDoc prepares and organizes clinical work; your EMR remains the official system of record.'],
    ['How does professional verification work?', 'Professional verification has a five-day review target. This is separate from payment: an active subscription is required for clinical access, and registration does not include a five-day free trial.'],
    ['What if verification is not complete?', 'Pending verification does not automatically suspend a paying account after five days. We may contact you for more information; suspended accounts cannot access the service.'],
    ['What plans are available?', 'GPTDoc offers Professional Monthly at CAD $50/month and Professional Annual at CAD $500/year. All prices are in Canadian dollars. There is no free plan or free trial.'],
    ['Is my professional information confidential?', 'Yes. It is used only to establish eligibility and protect service access; it is never sold or used for unrelated purposes.'],
  ];
  return <PublicShell><Helmet><title>FAQ — GPTDoc</title><link rel="canonical" href={publicSiteUrl('/faq')} /></Helmet><main className="px-4 py-20 sm:px-6"><div className="mx-auto max-w-3xl"><p className="text-sm font-semibold uppercase tracking-[.18em] text-primary">FAQ</p><h1 className="mt-3 text-4xl font-bold">{fr ? 'Questions fréquentes' : 'Frequently asked questions'}</h1><p className="mt-4 text-muted-foreground">{fr ? 'Réponses claires sur le produit, la vérification et les tarifs.' : 'Straight answers about the product, verification, and pricing.'}</p><Accordion type="single" collapsible className="mt-10 space-y-3">{items.map(([q,a],i)=><AccordionItem key={q} value={`q-${i}`} className="rounded-xl border border-border bg-card px-5"><AccordionTrigger className="text-left">{q}</AccordionTrigger><AccordionContent className="leading-6 text-muted-foreground">{a}</AccordionContent></AccordionItem>)}</Accordion></div></main></PublicShell>;
}
