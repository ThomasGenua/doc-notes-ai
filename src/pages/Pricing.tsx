import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { PublicShell } from '@/components/public/PublicShell';
import { publicSiteUrl } from '@/lib/publicSite';

export default function Pricing() {
  return <PublicShell><Helmet><title>Pricing — GPTDoc</title><meta name="description" content="GPTDoc Professional: CAD $50 monthly or CAD $500 annually." /><link rel="canonical" href={publicSiteUrl('/pricing')} /></Helmet>
    <main className="mx-auto max-w-3xl px-4 py-20"><h1 className="text-4xl font-bold">Pricing</h1>
      <div className="my-8 grid gap-6 sm:grid-cols-2">{[['Professional Monthly', 'CAD $50 / month'], ['Professional Annual', 'CAD $500 / year']].map(([name, price]) => <section key={name} className="rounded-xl border p-6"><h2 className="text-xl font-semibold">{name}</h2><p className="mt-4 text-2xl">{price}</p></section>)}</div>
      <p>An active subscription is required for clinical access. Professional verification is separate from payment. The five-day review target is not a free trial and pending verification does not automatically suspend a paying account.</p>
      <Link className="mt-8 inline-block text-primary underline" to="/auth?mode=signup">Create an account</Link>
    </main></PublicShell>;
}
