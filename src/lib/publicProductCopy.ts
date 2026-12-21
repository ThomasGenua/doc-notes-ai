/** Public wording is shared by signup and marketing; it never grants access.
 * The server remains authoritative for plans, free-note limits and verification. */
export function publicProductCopy(language: string) {
  return language === 'fr' ? {
    audience: 'Conçu pour les cliniciennes et cliniciens indépendants.',
    ai: 'L’IA aide à transcrire et à rédiger, lorsque le service est configuré et le consentement confirmé. Les recommandations de diagnostic et de traitement ne sont pas incluses.',
    emr: 'Copiez ou téléchargez la note signée, puis classez-la dans votre DME. Les cliniques disposant d’une connexion FHIR approuvée peuvent transmettre une copie signée et vérifier le reçu du DME.',
    verification: 'Nous visons une vérification du permis sous cinq jours. Ce délai est distinct des notes gratuites et de la facturation. Une vérification en attente ne suspend pas automatiquement l’accès après cinq jours.',
    clinic: 'Oui, sans partager les dossiers. Nommez votre clinique en configurant votre compte, ou plus tard à l’écran Abonnement, puis invitez vos collègues au moyen d’un lien. Un forfait clinique réunit tout le monde sur une seule facture. Chaque dossier appartient à un seul clinicien, et ses collègues ne peuvent pas l’ouvrir. Vous pouvez confier les consignes écrites d’une tâche à un collègue ou à un membre du personnel, désigner un remplaçant pour vos absences et partager des formulaires vierges.',
    officeStaff: 'Oui, avec une place pour le personnel de bureau, que le propriétaire de la clinique achète. Elle donne accès à l’accueil : l’horaire du jour de chaque clinicien qui l’autorise, la prise et la modification des rendez-vous, l’arrivée des patients et l’inscription des nouveaux. Le personnel de bureau ne voit jamais les notes, les enregistrements, les ordonnances ni les résultats, et chaque consultation et modification est consignée dans le journal d’audit du clinicien.',
    outsideScope: 'Les interactions entre médicaments, la soumission de demandes de paiement OHIP, les appels vidéo intégrés et les dossiers partagés entre cliniciens ne sont pas inclus.',
  } : {
    audience: 'Designed for independent clinicians.',
    ai: 'AI helps transcribe and draft when the service is configured and consent is confirmed. Diagnosis and treatment recommendations are not included.',
    emr: 'Copy or download the signed note, then file it in your EMR. Clinics with an approved FHIR connection can file a signed copy and verify the EMR receipt.',
    verification: 'We aim to review your licence within five days. This is separate from free notes and billing. Pending verification does not automatically pause access after five days.',
    clinic: 'Yes, without sharing charts. Name your clinic when you set up your account, or later on the Subscription screen, then invite colleagues with a link. A clinic plan puts everyone on one bill. Each chart belongs to one clinician, and colleagues cannot open it. You can hand a task’s written instructions to a colleague or staff member, name a backup for your away dates, and share blank forms.',
    officeStaff: 'Yes, with an office staff seat, which the clinic’s owner buys. It opens a front desk: the day schedule of each clinician who allows it, booking and changing visits, checking patients in, and registering new ones. Office staff never see notes, recordings, prescriptions or results, and every look and change is in the clinician’s audit log.',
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
