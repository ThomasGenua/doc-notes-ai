import { Helmet } from 'react-helmet-async';
import { PublicShell } from '@/components/public/PublicShell';
import { publicSiteUrl } from '@/lib/publicSite';

export default function Contact() {
  return <PublicShell><Helmet><title>Contact — GPTDoc</title><meta name="description" content="Contact GPTDoc about privacy, access to your information, or data processing." /><link rel="canonical" href={publicSiteUrl('/contact')} /></Helmet>
    <main className="mx-auto max-w-3xl px-4 py-20"><h1 className="text-4xl font-bold">Contact GPTDoc</h1>
      <p className="mt-6">For privacy questions, requests to access or correct your information, or details about where your data is processed, email <a className="text-primary underline" href="mailto:privacy@gptdoc.ai">privacy@gptdoc.ai</a>.</p>
      <p className="mt-4 text-muted-foreground">Please describe your question without including patient names, clinical records, recordings, passwords, or payment details. We can arrange an appropriate way to follow up if more information is needed.</p>
    </main></PublicShell>;
}
