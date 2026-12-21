import type { ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AccountAccessSummary } from '@/components/public/AccountAccessSummary';
import { ClinicEstimate } from '@/components/public/ClinicEstimate';
import { MarketSelector } from '@/components/public/MarketSelector';
import { PublicMeta } from '@/components/public/PublicMeta';
import { PublicShell } from '@/components/public/PublicShell';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/hooks/useLanguage';
import { priceLabel, unconfirmedPrice } from '@/lib/publicPrices';
import { publicProductCopy } from '@/lib/publicProductCopy';
import { usePublicMarket } from '@/lib/publicRegion';

/** One plan: who it is for, what it costs, and what it comes to. */
function Plan({ name, audience, price, points, highlight = false, children }: {
  name: string;
  audience: string;
  price: ReactNode;
  points: string[];
  highlight?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className={`flex flex-col rounded-2xl border bg-card p-6 ${highlight ? 'border-primary shadow-lg' : 'border-border'}`}>
      <h2 className="text-2xl font-semibold">{name}</h2>
      <p className="mt-2 text-sm text-muted-foreground">{audience}</p>
      {price}
      <ul className="mt-6 space-y-3 text-sm">
        {points.map((point) => (
          <li key={point} className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            <span>{point}</span>
          </li>
        ))}
      </ul>
      {children && <div className="mt-auto pt-6">{children}</div>}
    </section>
  );
}

export default function Pricing() {
  const { language } = useLanguage(); const fr = language === 'fr';
  const copy = publicProductCopy(language);
  const market = usePublicMarket();
  const { prices } = market;
  const monthly = priceLabel(language, prices, 'pro_monthly');
  const yearly = priceLabel(language, prices, 'pro_yearly');
  const clinic = priceLabel(language, prices, 'clinic_monthly');
  const staff = priceLabel(language, prices, 'clinic_staff_monthly');
  const plans = 1 + Number(Boolean(clinic)) + Number(Boolean(staff));
  const amount = (text: string) => <p className="mt-4 text-xl font-semibold">{text}</p>;
  return <PublicShell>
    <PublicMeta
      path="/pricing"
      title={fr ? 'Tarifs' : 'Pricing'}
      description={fr
        ? 'Ce que coûte GPTDoc pour un médecin, pour une clinique et pour le personnel de bureau, ce que comprend chaque forfait, et ses limites.'
        : 'What GPTDoc costs for a doctor, for a clinic and for office staff, what each plan includes, and its limits.'}
    />
    <main className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
      <div className="max-w-2xl">
        <h1 className="text-4xl font-bold">{fr ? 'Tarifs' : 'Pricing'}</h1>
        <MarketSelector market={market} fr={fr} />
      </div>

      <div className={`mt-6 grid gap-6 ${plans === 3 ? 'lg:grid-cols-3' : plans === 2 ? 'md:grid-cols-2' : 'max-w-xl'}`}>
        <Plan
          highlight
          name={fr ? 'Professionnel' : 'Professional'}
          audience={fr ? 'Pour une clinicienne ou un clinicien.' : 'For one clinician.'}
          price={<>{amount(monthly ?? unconfirmedPrice(language))}{yearly && amount(yearly)}</>}
          points={fr
            ? ['Préparation et révision des notes', 'Signature et historique des consultations', 'Export manuel vers votre DME']
            : ['Note preparation and review', 'Signing and consultation history', 'Manual export to your EMR']}
        >
          <Button className="w-full" asChild><Link to="/auth?mode=signup">{fr ? 'Créer un compte' : 'Create an account'}</Link></Button>
        </Plan>
        {clinic && (
          <Plan
            name={fr ? 'Clinique' : 'Clinic'}
            audience={fr ? 'Une seule facture mensuelle pour la clinique, une place par clinicien.' : 'One monthly bill for the clinic, a seat for each clinician.'}
            price={amount(clinic)}
            points={fr
              ? ['Tout ce que comprend le forfait Professionnel, pour chaque place', 'Le propriétaire du cabinet achète le forfait et choisit le nombre de places', 'Les collègues se joignent par invitation et sont couverts dès qu’ils acceptent', 'Chaque clinicien garde ses propres dossiers : le forfait ne partage pas les dossiers des patients', 'Le personnel n’occupe pas de place']
              : ['Everything in Professional, for each seat', 'The practice owner buys the plan and chooses the number of seats', 'Colleagues join by invitation and are covered as soon as they accept', 'Each clinician keeps their own records: the plan does not share patient charts', 'Staff do not take a seat']}
          />
        )}
        {staff && (
          <Plan
            name={fr ? 'Personnel de bureau' : 'Office staff'}
            audience={fr ? 'Une place pour chaque membre du personnel de la clinique : réception, adjointe administrative, gestionnaire.' : 'A seat for each member of the clinic’s staff: front desk, office assistant, manager.'}
            price={amount(staff)}
            points={fr
              ? ['L’accueil : l’horaire du jour de chaque clinicien qui l’autorise', 'Prendre et modifier les rendez-vous, accueillir et inscrire les patients', 'Jamais les notes, les enregistrements, les ordonnances ni les résultats', 'Chaque consultation et modification est consignée dans le journal d’audit du clinicien', 'Le propriétaire du cabinet achète les places']
              : ['A front desk: the day schedule of each clinician who allows it', 'Book and change visits, check patients in and register them', 'Never notes, recordings, prescriptions or results', 'Every look and change is recorded in the clinician’s audit log', 'The practice owner buys the seats']}
          />
        )}
      </div>

      {clinic && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <ClinicEstimate language={language} prices={prices} />
          <section className="rounded-2xl border border-border p-6">
            <h2 className="text-xl font-semibold">{fr ? 'Pour commencer avec votre clinique' : 'Starting with your clinic'}</h2>
            <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
              {(fr
                ? ['Créez votre compte et nommez votre clinique pendant la configuration, ou plus tard à l’écran Abonnement.', 'Choisissez le nombre de places à l’écran Abonnement et payez en ligne.', 'Envoyez à chaque collègue et à chaque membre du personnel son lien d’invitation.']
                : ['Create your account and name your clinic during setup, or later on the Subscription screen.', 'Choose the number of seats on the Subscription screen and pay online.', 'Send each colleague and staff member their invitation link.']
              ).map((step) => <li key={step}>{step}</li>)}
            </ol>
          </section>
        </div>
      )}

      <div className="mt-6 max-w-3xl"><AccountAccessSummary pricingLink={false} /></div>

      <div className="mt-10 grid gap-10 md:grid-cols-2">
        <section>
          <h2 className="text-xl font-semibold">{fr ? 'Ce qui est inclus' : 'What is included'}</h2>
          <p className="mt-3">{fr ? 'Préparation et révision des notes, signature, historique des consultations et export manuel.' : 'Note preparation and review, signing, consultation history and manual export.'}</p>
          <p className="mt-3">{copy.ai}</p>
        </section>
        <section>
          <h2 className="text-xl font-semibold">{fr ? 'Limites à connaître' : 'Limits to know'}</h2>
          <p className="mt-3">{copy.emr}</p>
          <p className="mt-3">{copy.outsideScope}</p>
          <p className="mt-3">{fr ? 'Il n’y a pas de forfait gratuit permanent. Après l’essai ou la fin d’un abonnement, les dossiers restent consultables; un abonnement actif permet de continuer à documenter. La date limite pour terminer les notes d’essai est indiquée dans l’application.' : 'There is no ongoing free plan. After the trial or a subscription ends, existing records remain readable; an active subscription lets you keep documenting. The deadline for finishing trial notes is shown in the app.'}</p>
        </section>
      </div>
      <p className="mt-8 max-w-3xl">{fr ? 'Vérifiez le total, les taxes et les conditions au paiement. Pour toute question sur les limites, l’annulation, les remboursements ou l’assistance, contactez-nous avant de souscrire. Aucun délai de réponse prioritaire ni service 24 h/24 n’est promis.' : 'Review the total, taxes and terms at checkout. For questions about limits, cancellation, refunds or support, contact us before subscribing. No priority-response time or 24/7 support is promised.'}</p>
      <p className="mt-6"><Link className="text-primary underline" to="/contact">{fr ? 'Contacter l’assistance' : 'Contact support'}</Link></p>
    </main></PublicShell>;
}
