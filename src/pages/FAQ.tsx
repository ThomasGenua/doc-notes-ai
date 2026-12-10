import { MessagesSquare } from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { PublicIntro } from '@/components/public/PublicIntro';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { trialTerms, useTrialOffer } from '@/hooks/useTrialOffer';
import { publicSiteUrl } from '@/lib/publicSite';

export default function FAQ() {
  const { language } = useLanguage();
  const fr = language === 'fr';
  const days = useTrialOffer();
  const items = fr ? [
    ['À qui s’adresse GPTDoc?', 'Aux médecins et au personnel administratif des cabinets, cliniques et hôpitaux au Canada, au Royaume-Uni et aux États-Unis. Chaque personne souscrit son propre abonnement.'],
    ['GPTDoc remplace-t-il mon DME?', 'Non. GPTDoc prépare et organise votre travail clinique; votre DME demeure le dossier officiel.'],
    ['Comment fonctionne la période de vérification?', 'Les médecins fournissent leur organisme de réglementation, leur numéro de permis et leur spécialité. Ils peuvent utiliser leur abonnement pendant la vérification. Le personnel administratif confirme son courriel et n’a pas à fournir de permis.'],
    ['Que peut faire le personnel administratif?', 'Saisir et structurer des notes avec l’IA, gérer les notes, consulter l’horaire et enregistrer les arrivées. Le scribe, la transcription et la signature sont réservés aux médecins.'],
    ['Quels sont les forfaits?', 'Les médecins paient 79 $ CAD par mois ou 790 $ CAD par an (économie annuelle de 158 $ CAD). Le personnel administratif paie 56 $ CAD par mois ou 560 $ CAD par an (deux mois offerts). Tous les prix sont en dollars canadiens.' + (days ? ' ' + trialTerms(days, true) : '')],
    ['Mes renseignements professionnels sont-ils confidentiels?', 'Oui. Ils servent uniquement à établir votre admissibilité et à protéger l’accès au service; ils ne sont pas vendus ni utilisés à d’autres fins.'],
  ] : [
    ['Who is GPTDoc for?', 'Doctors and medical office staff in Canada, the UK, and the US. Each person signs up for an individual account.'],
    ['Does GPTDoc replace my EMR?', 'No. GPTDoc prepares and organizes clinical work; your EMR remains the official system of record.'],
    ['How does professional verification work?', 'Doctors provide their regulator, licence number and specialty. They can use their subscription during review. Admin staff confirm their email and are exempt from professional verification.'],
    ['What can admin staff do?', 'Type notes, convert them to structured drafts with AI, manage notes, schedule appointments and check patients in. Recording, transcription and signing are available to doctors.'],
    ['What plans are available?', 'Doctors pay CAD $79/month or CAD $790/year, saving CAD $158 annually. Admin staff pay CAD $56/month or CAD $560/year, equivalent to two months free. All prices are in Canadian dollars.' + (days ? ' ' + trialTerms(days, false) : '')],
    ['Is my professional information confidential?', 'Yes. It is used only to establish eligibility and protect service access; it is never sold or used for unrelated purposes.'],
  ];
  return (
    <PublicShell>
      <Helmet><title>FAQ — GPTDoc</title><link rel="canonical" href={publicSiteUrl('/faq')} /></Helmet>
      <main className="site-width pb-16 pt-5">
        <PublicIntro tone="tone-violet" icon={MessagesSquare} section="FAQ"
          title={fr ? 'Questions fréquentes' : 'Frequently asked questions'}
          description={fr ? 'Réponses claires sur le produit, la vérification et les tarifs.' : 'Straight answers about the product, verification, and pricing.'} />
        <Accordion type="single" collapsible className="mx-auto mt-8 max-w-3xl space-y-3">
          {items.map(([q, a], i) => (
            <AccordionItem key={q} value={`q-${i}`} className="rounded-2xl border bg-card px-5 shadow-card data-[state=open]:border-violet-ink/40 data-[state=open]:bg-violet-wash/40">
              <AccordionTrigger>{q}</AccordionTrigger><AccordionContent className="max-w-prose leading-7 text-muted-foreground">{a}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </main>
    </PublicShell>
  );
}
