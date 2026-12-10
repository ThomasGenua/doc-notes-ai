import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicSiteUrl } from '@/lib/publicSite';
import { AccountAccessSummary } from '@/components/public/AccountAccessSummary';
import { publicProductCopy } from '@/lib/publicProductCopy';
import { usePublicMarket } from '@/lib/publicRegion';
import { MarketSelector } from '@/components/public/MarketSelector';
import { priceLabel, unconfirmedPrice } from '@/lib/publicPrices';

export default function Pricing() {
  const { language } = useLanguage(); const fr = language === 'fr';
  const copy = publicProductCopy(language);
  const market = usePublicMarket();
  const { prices } = market;
  const monthly = priceLabel(language, prices, 'pro_monthly');
  const yearly = priceLabel(language, prices, 'pro_yearly');
  const clinic = priceLabel(language, prices, 'clinic_monthly');
  const staff = priceLabel(language, prices, 'clinic_staff_monthly');
  return <PublicShell><Helmet><title>Pricing — GPTDoc</title><link rel="canonical" href={publicSiteUrl('/pricing')} /></Helmet>
    <main className="mx-auto max-w-3xl px-6 py-20">
      <h1 className="text-4xl font-bold">{fr ? 'Tarifs' : 'Pricing'}</h1>
      <MarketSelector market={market} fr={fr} />
      <h2 className="mt-8 text-2xl">{fr ? 'Professionnel' : 'Professional'}</h2>
      <p className="mt-4 text-xl">{monthly ?? unconfirmedPrice(language)}</p>
      {yearly && <p className="mt-2 text-xl">{yearly}</p>}
      <AccountAccessSummary pricingLink={false} />
      {clinic && <section><h2 className="mt-8 text-2xl">{fr ? 'Clinique' : 'Clinic'}</h2>
      <p className="mt-4 text-xl">{clinic}</p>
      <p className="mt-3">{fr ? 'Une seule facture mensuelle pour la clinique, une place par clinicien. Le propriétaire du cabinet achète le forfait et choisit le nombre de places; les collègues se joignent par invitation et sont couverts dès qu’ils acceptent. Le personnel n’occupe pas de place. Chaque clinicien garde ses propres dossiers : le forfait ne partage pas les dossiers des patients.' : 'One monthly bill for the clinic, a seat for each clinician. The practice owner buys the plan and chooses the number of seats; colleagues join by invitation and are covered as soon as they accept. Staff do not take a seat. Each clinician keeps their own records: the plan does not share patient charts.'}</p>
      </section>}
      {staff && <section><h2 className="mt-8 text-2xl">{fr ? 'Personnel de bureau' : 'Office staff'}</h2>
      <p className="mt-4 text-xl">{staff}</p>
      <p className="mt-3">{fr ? 'Une place pour chaque membre du personnel de bureau de la clinique : réception, adjointe administrative, gestionnaire. La place donne accès à l’accueil : l’horaire du jour de chaque clinicien qui l’autorise, la prise et la modification des rendez-vous et l’inscription des patients. Le personnel ne voit jamais les notes, les enregistrements, les ordonnances ni les résultats. Chaque clinicien décide s’il ouvre son horaire, et chaque consultation et modification est consignée dans son journal d’audit. Le propriétaire du cabinet achète les places.' : 'A seat for each member of the clinic’s office staff: front desk, office assistant, manager. The seat opens the front desk: the day schedule of each clinician who allows it, booking and changing visits, and registering patients. Staff never see notes, recordings, prescriptions or results. Each clinician decides whether to open their schedule, and every look and change is recorded in their audit log. The practice owner buys the seats.'}</p>
      </section>}
      <h2 className="mt-8 text-xl font-semibold">{fr ? 'Ce qui est inclus' : 'What is included'}</h2>
      <p className="mt-3">{fr ? 'Préparation et révision des notes, signature, historique des consultations et export manuel.' : 'Note preparation and review, signing, consultation history and manual export.'}</p>
      <p className="mt-3">{copy.ai}</p>
      <h2 className="mt-8 text-xl font-semibold">{fr ? 'Limites à connaître' : 'Limits to know'}</h2>
      <p className="mt-3">{copy.emr}</p>
      <p className="mt-3">{copy.outsideScope}</p>
      <p className="mt-3">{fr ? 'Il n’y a pas de forfait gratuit permanent. Après l’essai ou la fin d’un abonnement, les dossiers restent consultables; un abonnement actif permet de continuer à documenter. La date limite pour terminer les notes d’essai est indiquée dans l’application.' : 'There is no ongoing free plan. After the trial or a subscription ends, existing records remain readable; an active subscription lets you keep documenting. The deadline for finishing trial notes is shown in the app.'}</p>
      <p className="mt-4">{fr ? 'Vérifiez le total, les taxes et les conditions au paiement. Pour toute question sur les limites, l’annulation, les remboursements ou l’assistance, contactez-nous avant de souscrire. Aucun délai de réponse prioritaire ni service 24 h/24 n’est promis.' : 'Review the total, taxes and terms at checkout. For questions about limits, cancellation, refunds or support, contact us before subscribing. No priority-response time or 24/7 support is promised.'}</p>
      <div className="mt-8 flex flex-wrap gap-x-6 gap-y-3">
        <Link className="text-primary underline" to="/contact">{fr ? 'Contacter l’assistance' : 'Contact support'}</Link>
        <Link className="text-primary underline" to="/auth?mode=signup">{fr ? 'Créer un compte' : 'Create an account'}</Link>
      </div>
    </main></PublicShell>;
}
