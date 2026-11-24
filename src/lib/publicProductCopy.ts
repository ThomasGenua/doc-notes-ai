/** Public wording is shared by signup and marketing; it never grants access.
 * The server remains authoritative for plans, free-note limits and verification. */
export function publicProductCopy(language: string) {
  return language === 'fr' ? {
    audience: 'Conçu d’abord pour les cliniciennes et cliniciens indépendants en Ontario.',
    ai: 'L’IA aide à transcrire et à rédiger, lorsque le service est configuré et le consentement confirmé. Les recommandations de diagnostic et de traitement ne sont pas incluses.',
    emr: 'Copiez ou téléchargez la note signée, puis classez-la dans votre DME. GPTDoc ne fournit pas de connexion directe au fournisseur du DME ni de confirmation automatique du classement.',
    verification: 'Nous visons une vérification du permis sous cinq jours. Ce délai est distinct des notes gratuites et de la facturation. Une vérification en attente ne suspend pas automatiquement l’accès après cinq jours.',
    plans: '50 $ CAD/mois ou 500 $ CAD/an',
    clinicPlan: '45 $ CAD par clinicien par mois',
    staffSeat: '49 $ CAD par membre du personnel par mois',
    outsideScope: 'Les interactions entre médicaments, la soumission de demandes de paiement OHIP, les appels vidéo intégrés et les dossiers partagés entre cliniciens ne sont pas inclus.',
  } : {
    audience: 'Designed first for independent clinicians in Ontario.',
    ai: 'AI helps transcribe and draft when the service is configured and consent is confirmed. Diagnosis and treatment recommendations are not included.',
    emr: 'Copy or download the signed note, then file it in your EMR. GPTDoc does not provide a direct vendor connection or automatically confirm filing.',
    verification: 'We aim to review your licence within five days. This is separate from free notes and billing. Pending verification does not automatically pause access after five days.',
    plans: 'CAD $50/month or $500/year',
    clinicPlan: 'CAD $45 per clinician per month',
    staffSeat: 'CAD $49 per staff member per month',
    outsideScope: 'Drug-interaction checking, OHIP claim submission, built-in video calls and shared charts between clinicians are not included.',
  };
}

export function publicOfferCopy(language: string, limit: number | null): string {
  const fr = language === 'fr';
  if (limit !== null && Number.isSafeInteger(limit) && limit > 0) return fr
    ? `Vos ${limit} premières notes enregistrées sont gratuites, sans carte. Abonnez-vous ensuite pour documenter de nouvelles visites. L’utilisation de l’IA a une limite d’essai distincte.`
    : `Your first ${limit} saved notes are free, with no card. Subscribe afterwards to document new visits. AI usage has a separate trial limit.`;
  if (limit === 0) return fr
    ? 'Aucune allocation de notes gratuites n’est actuellement offerte. Un abonnement est nécessaire pour commencer à documenter.'
    : 'No free-note allowance is currently offered. A subscription is required to start documenting.';
  return fr
    ? 'L’offre éventuelle de notes gratuites n’est pas encore confirmée. Sans allocation gratuite, un abonnement est nécessaire pour documenter.'
    : 'Any free-note offer has not yet been confirmed. Without a free allowance, a subscription is required to document visits.';
}
