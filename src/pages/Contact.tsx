import { Helmet } from 'react-helmet-async';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicSiteUrl } from '@/lib/publicSite';

export default function Contact() {
  const { language } = useLanguage(); const fr = language === 'fr';
  return <PublicShell><Helmet><title>Contact — GPTDoc</title><link rel="canonical" href={publicSiteUrl('/contact')} /></Helmet>
    <main className="mx-auto max-w-3xl px-6 py-20">
      <h1 className="text-4xl font-bold">{fr ? 'Nous joindre' : 'Contact us'}</h1>
      <p className="mt-6">{fr ? 'Pour les questions de confidentialité, d’accès au compte ou de produit :' : 'For privacy, account-access or product questions:'}</p>
      <a className="mt-4 inline-block text-primary underline" href="mailto:privacy@gptdoc.ai">privacy@gptdoc.ai</a>
      <p className="mt-6">{fr ? 'N’envoyez pas de renseignements sur les patients, de notes, d’enregistrements ou de mots de passe par courriel. Ce service ne fournit pas de soins médicaux ni de soutien d’urgence.' : 'Do not email patient information, notes, recordings or passwords. This inbox does not provide medical care or emergency support.'}</p>
    </main></PublicShell>;
}
