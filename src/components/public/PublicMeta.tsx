import { Helmet } from 'react-helmet-async';
import { publicSiteUrl } from '@/lib/publicSite';

/**
 * A public page's title, description and address, and the card a shared link
 * shows.
 *
 * The build writes these into each page's own HTML and takes the application's
 * out (scripts/prerender-marketing.mjs). A page that only named itself was a
 * search result with no description, and a shared link with no picture.
 */
export function PublicMeta({ path, title, description }: { path: string; title: string; description: string }) {
  const name = `${title} — GPTDoc`;
  const url = publicSiteUrl(path);
  const image = publicSiteUrl('/og-image.png');
  return (
    <Helmet>
      <title>{name}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={url} />
      <meta property="og:title" content={name} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={url} />
      <meta property="og:type" content="website" />
      <meta property="og:image" content={image} />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:image:alt" content="GPTDoc" />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={name} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={image} />
    </Helmet>
  );
}
