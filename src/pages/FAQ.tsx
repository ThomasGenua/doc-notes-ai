import { MessagesSquare } from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { PublicIntro } from '@/components/public/PublicIntro';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicSiteUrl } from '@/lib/publicSite';

export default function FAQ() {
  const { language } = useLanguage();
  const fr = language === 'fr';
  const items = fr ? [
    ['À qui s’adresse GPTDoc?', 'Aux médecins au Canada, au Royaume-Uni et aux États-Unis qui exercent en cabinet privé, en clinique, à l’hôpital ou dans plusieurs milieux.'],
    ['GPTDoc remplace-t-il mon DME?', 'Non. GPTDoc prépare et organise votre travail clinique; votre DME demeure le dossier officiel.'],
    ['Comment fonctionne la période de vérification?', 'Vous pouvez utiliser votre compte pendant cinq jours après l’inscription. Nous vérifions votre permis auprès de l’organisme provincial ou territorial indiqué.'],
    ['Que se passe-t-il si ma vérification n’est pas terminée?', 'Après cinq jours, la connexion est suspendue jusqu’à la vérification. Le message de connexion vous indiquera de communiquer avec le webmestre.'],
    ['Quels sont les forfaits?', 'GPTDoc propose Professionnel mensuel à 50 $ CAD/mois et annuel à 500 $ CAD/an. Tous les prix sont en dollars canadiens. Il n\'y a ni forfait gratuit ni essai.'],
    ['Mes renseignements professionnels sont-ils confidentiels?', 'Oui. Ils servent uniquement à établir votre admissibilité et à protéger l’accès au service; ils ne sont pas vendus ni utilisés à d’autres fins.'],
  ] : [
    ['Who is GPTDoc for?', 'Doctors in Canada, the UK, and the US working in private practice, clinics, hospitals, or across multiple care settings.'],
    ['Does GPTDoc replace my EMR?', 'No. GPTDoc prepares and organizes clinical work; your EMR remains the official system of record.'],
    ['How does professional verification work?', 'You may use your account for five days after registration while we verify your licence with the provincial or territorial regulator you provide.'],
    ['What if verification is not complete?', 'After five days, sign-in is paused until verification is complete. The sign-in message directs you to contact the webmaster.'],
    ['What plans are available?', 'GPTDoc offers Professional Monthly at CAD $50/month and Professional Annual at CAD $500/year. All prices are in Canadian dollars. There is no free plan or free trial.'],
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
