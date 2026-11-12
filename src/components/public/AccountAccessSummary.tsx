import { Link } from 'react-router-dom';
import { useUiLanguage } from '@/hooks/useUiTranslation';
import { useTrialOffer } from '@/hooks/useTrialOffer';
import { publicOfferCopy, publicProductCopy } from '@/lib/publicProductCopy';

export function AccountAccessSummary({ pricingLink = true }: { pricingLink?: boolean }) {
  const language = useUiLanguage();
  const freeNotes = useTrialOffer();
  const fr = language === 'fr';
  return <aside className="my-5 space-y-2 rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground"
    aria-label={fr ? 'Accès et vérification' : 'Access and verification'}>
    <p>{publicOfferCopy(language, freeNotes)}</p>
    <p>{publicProductCopy(language).verification}</p>
    {pricingLink && <Link className="inline-block text-primary underline" to="/pricing">{fr ? 'Voir les tarifs et les limites' : 'See pricing and limits'}</Link>}
  </aside>;
}
