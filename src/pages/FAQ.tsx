import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { PublicMeta } from '@/components/public/PublicMeta';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { usePublicMarket } from '@/lib/publicRegion';
import { priceLabel, unconfirmedPrice } from '@/lib/publicPrices';
import { publicOfferCopy, publicProductCopy } from '@/lib/publicProductCopy';

export default function FAQ() {
  const { language } = useLanguage();
  const fr = language === 'fr';
  // A server setting, zero where no free notes are offered; said only once known.
  const { trialNoteLimit: freeNotes, prices } = usePublicMarket();
  const pricing = priceLabel(language, prices, 'pro_monthly');
  // Said with the answer when it is confirmed, and left out when it is not.
  const clinicPrice = priceLabel(language, prices, 'clinic_monthly');
  const staffPrice = priceLabel(language, prices, 'clinic_staff_monthly');
  const copy = publicProductCopy(language);
  const items = fr ? [
    ['À qui s’adresse GPTDoc?', 'Aux cliniciens indépendants qui souhaitent préparer et réviser leurs notes.'],
    ['GPTDoc remplace-t-il mon DME?', 'Non. GPTDoc prépare et organise votre travail clinique; votre DME demeure le dossier officiel.'],
    ['Comment fonctionne la période de vérification?', copy.verification],
    ['Que se passe-t-il si ma vérification n’est pas terminée?', 'Une vérification en attente ne suspend pas automatiquement votre accès après cinq jours. Un compte peut être suspendu après examen; communiquez avec nous pour connaître son statut.'],
    ['Quels sont les forfaits?', `${pricing ? pricing + '.' : unconfirmedPrice(language)} ${publicOfferCopy(language, freeNotes)} Il n’y a pas de forfait gratuit permanent.`],
    ['Pouvons-nous l’utiliser à plusieurs dans une même clinique?', `${copy.clinic}${clinicPrice ? ` ${clinicPrice}.` : ''}`],
    ['Notre réception peut-elle l’utiliser?', `${copy.officeStaff}${staffPrice ? ` ${staffPrice}.` : ''}`],
    ['Que fait l’IA?', copy.ai],
    ['Comment la note arrive-t-elle dans mon DME?', copy.emr],
    ['Mes renseignements professionnels sont-ils confidentiels?', 'Oui. Ils servent uniquement à établir votre admissibilité et à protéger l’accès au service; ils ne sont pas vendus ni utilisés à d’autres fins.'],
  ] : [
    ['Who is GPTDoc for?', 'Independent clinicians who want help preparing and reviewing their notes.'],
    ['Does GPTDoc replace my EMR?', 'No. GPTDoc prepares and organizes clinical work; your EMR remains the official system of record.'],
    ['How does professional verification work?', copy.verification],
    ['What if verification is not complete?', 'Accounts may be suspended following review; contact us if you need a status update. Pending verification alone does not create a five-day lockout.'],
    ['What plans are available?', `${pricing ? pricing + '.' : unconfirmedPrice(language)} ${publicOfferCopy(language, freeNotes)} There is no ongoing free plan.`],
    ['Can several clinicians use it in one clinic?', `${copy.clinic}${clinicPrice ? ` ${clinicPrice}.` : ''}`],
    ['Can our front desk use it?', `${copy.officeStaff}${staffPrice ? ` ${staffPrice}.` : ''}`],
    ['What does the AI do?', copy.ai],
    ['How does my note reach my EMR?', copy.emr],
    ['Is my professional information confidential?', 'Yes. It is used only to establish eligibility and protect service access; it is never sold or used for unrelated purposes.'],
  ];
  return <PublicShell>
    <PublicMeta
      path="/faq"
      title={fr ? 'Questions fréquentes' : 'FAQ'}
      description={fr
        ? 'À qui s’adresse GPTDoc, comment la note arrive dans votre DME, la vérification du permis, les tarifs, les cliniques et le personnel de bureau.'
        : 'Who GPTDoc is for, how notes reach your EMR, licence verification, prices, clinics and office staff.'}
    />
    <main className="px-4 py-20 sm:px-6"><div className="mx-auto max-w-3xl"><p className="text-sm font-semibold uppercase tracking-[.18em] text-primary">FAQ</p><h1 className="mt-3 text-4xl font-bold">{fr ? 'Questions fréquentes' : 'Frequently asked questions'}</h1><p className="mt-4 text-muted-foreground">{fr ? 'Réponses claires sur le produit, la vérification et les tarifs.' : 'Straight answers about the product, verification, and pricing.'}</p><Accordion type="single" collapsible className="mt-10 space-y-3">{items.map(([q,a],i)=><AccordionItem key={q} value={`q-${i}`} className="rounded-xl border border-border bg-card px-5"><AccordionTrigger className="text-left">{q}</AccordionTrigger><AccordionContent forceMount className="leading-6 text-muted-foreground data-[state=closed]:hidden">{a}</AccordionContent></AccordionItem>)}</Accordion></div></main></PublicShell>;
}
