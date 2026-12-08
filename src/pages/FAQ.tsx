import { Helmet } from 'react-helmet-async';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicSiteUrl } from '@/lib/publicSite';
import { usePublicOffer } from '@/hooks/useTrialOffer';
import { priceLabel, unconfirmedPrice } from '@/lib/publicPrices';
import { publicOfferCopy, publicProductCopy } from '@/lib/publicProductCopy';

export default function FAQ() {
  const { language } = useLanguage();
  const fr = language === 'fr';
  // A server setting, zero where no free notes are offered; said only once known.
  const { trialNoteLimit: freeNotes, prices } = usePublicOffer();
  const pricing = priceLabel(language, prices, 'pro_monthly');
  const copy = publicProductCopy(language);
  const items = fr ? [
    ['À qui s’adresse GPTDoc?', 'D’abord aux cliniciens indépendants en Ontario qui souhaitent préparer et réviser leurs notes.'],
    ['GPTDoc remplace-t-il mon DME?', 'Non. GPTDoc prépare et organise votre travail clinique; votre DME demeure le dossier officiel.'],
    ['Comment fonctionne la période de vérification?', copy.verification],
    ['Que se passe-t-il si ma vérification n’est pas terminée?', 'Une vérification en attente ne suspend pas automatiquement votre accès après cinq jours. Un compte peut être suspendu après examen; communiquez avec nous pour connaître son statut.'],
    ['Quels sont les forfaits?', `${pricing ? pricing + '.' : unconfirmedPrice(language)} ${publicOfferCopy(language, freeNotes)} Il n’y a pas de forfait gratuit permanent.`],
    ['Que fait l’IA?', copy.ai],
    ['Comment la note arrive-t-elle dans mon DME?', copy.emr],
    ['Mes renseignements professionnels sont-ils confidentiels?', 'Oui. Ils servent uniquement à établir votre admissibilité et à protéger l’accès au service; ils ne sont pas vendus ni utilisés à d’autres fins.'],
  ] : [
    ['Who is GPTDoc for?', 'Independent clinicians in Ontario who want help preparing and reviewing their notes.'],
    ['Does GPTDoc replace my EMR?', 'No. GPTDoc prepares and organizes clinical work; your EMR remains the official system of record.'],
    ['How does professional verification work?', copy.verification],
    ['What if verification is not complete?', 'Accounts may be suspended following review; contact us if you need a status update. Pending verification alone does not create a five-day lockout.'],
    ['What plans are available?', `${pricing ? pricing + '.' : unconfirmedPrice(language)} ${publicOfferCopy(language, freeNotes)} There is no ongoing free plan.`],
    ['What does the AI do?', copy.ai],
    ['How does my note reach my EMR?', copy.emr],
    ['Is my professional information confidential?', 'Yes. It is used only to establish eligibility and protect service access; it is never sold or used for unrelated purposes.'],
  ];
  return <PublicShell><Helmet><title>FAQ — GPTDoc</title><link rel="canonical" href={publicSiteUrl('/faq')} /></Helmet><main className="px-4 py-20 sm:px-6"><div className="mx-auto max-w-3xl"><p className="text-sm font-semibold uppercase tracking-[.18em] text-primary">FAQ</p><h1 className="mt-3 text-4xl font-bold">{fr ? 'Questions fréquentes' : 'Frequently asked questions'}</h1><p className="mt-4 text-muted-foreground">{fr ? 'Réponses claires sur le produit, la vérification et les tarifs.' : 'Straight answers about the product, verification, and pricing.'}</p><Accordion type="single" collapsible className="mt-10 space-y-3">{items.map(([q,a],i)=><AccordionItem key={q} value={`q-${i}`} className="rounded-xl border border-border bg-card px-5"><AccordionTrigger className="text-left">{q}</AccordionTrigger><AccordionContent forceMount className="leading-6 text-muted-foreground data-[state=closed]:hidden">{a}</AccordionContent></AccordionItem>)}</Accordion></div></main></PublicShell>;
}
