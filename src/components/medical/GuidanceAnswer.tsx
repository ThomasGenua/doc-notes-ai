import {useUiTranslation} from '@/hooks/useUiTranslation';
import {GUIDANCE_LICENCE_URL,type GuidanceReference,type GuidanceResult} from '@/lib/canadianGuidance';
const external = { target: '_blank', rel: 'noopener noreferrer', referrerPolicy: 'no-referrer' } as const;

function Reference({ source }: { source: GuidanceReference }) {
  const ui = useUiTranslation();
  return <div className="space-y-1 text-sm">
    <a {...external} href={source.url} className="break-words font-medium underline" lang="en">{source.title}</a>
    <p>{source.authors} · {source.jurisdiction} · {ui('Source published')}: <time dateTime={source.published}>{source.published}</time></p>
    <p>{ui('Source update')}: {source.updated ? <time dateTime={source.updated}>{source.updated}</time> : ui('Not stated in this snapshot')}</p>
  </div>;
}

export function GuidanceAnswer({ result }: { result: GuidanceResult }) {
  const ui = useUiTranslation();
  if (result.kind === 'unavailable') return <p role="status">{ui('The source check failed. No answer is shown.')}</p>;
  if (result.kind === 'program') return <div className="rounded border p-3 space-y-1">
    <p role="status">{ui('Official Ontario pathway · source link only')}</p>
    <a {...external} className="underline" lang="en" href={result.pathway.url}>{result.pathway.label}</a>
    <p className="text-sm">{ui('Read the current criteria and exceptions at the source. No eligibility decision has been made.')}</p>
  </div>;
  if (result.kind === 'unanswered') return <p role="status">{ui('No approved source answers this exact question. Try a listed question or review other sources.')}</p>;
  if (result.kind === 'withheld') return <div className="space-y-2">
    <p role="status">{ui('No current clinical sign-off for this answer. You can read the original publication.')}</p>
    {result.references.map(source => <Reference key={source.url} source={source}/>)}
  </div>;
  const { topic } = result;
  return <div className="space-y-3">
    <p role="status" className="font-medium">{result.kind === 'preview'
      ? ui('Reviewer preview only — not validated for patient care.')
      : ui('Ontario clinical review: {reviewed}. Review expires: {expires}.', {reviewed: result.release.reviewedOn, expires: result.release.expiresOn})}</p>
    <p lang="en" className="font-semibold">{topic.question}</p>
    {topic.editorialScope&&<div><p>{ui('Population')}: <span lang="en">{topic.editorialScope.population}</span></p><p>{ui('Exclusions')}: <span lang="en">{topic.editorialScope.excludes}</span></p></div>}
    {topic.uncertainty && <p><strong>{ui('What this answer does not settle')}: </strong><span lang="en">{topic.uncertainty}</span></p>}
    {topic.findings.map(source => <article key={source.url} className="space-y-2 rounded border p-3">
      <h4 className="text-sm font-medium">{ui('Summary of this source')}</h4><p lang="en">{source.summary}</p>
      <h4 className="text-sm font-medium">{ui('Exact supporting passage')}</h4>
      <blockquote lang="en" cite={source.url} className="border-l-2 pl-3">{source.passage}</blockquote>
      <p lang="en" className="text-sm">{source.locator}</p>
      <Reference source={source}/>
      <a {...external} href={GUIDANCE_LICENCE_URL} className="text-sm underline">{source.licence}</a>
    </article>)}
    <h4 className="font-medium">{ui('Where sources differ')}</h4>
    {topic.findings.length === 1 ? <p>{ui('Only one source is included. Agreement with other guidelines has not been assessed.')}</p>
      : topic.differences ? <div className="space-y-1"><p lang="en">{topic.differences.note}</p>
        <ul className="list-disc pl-5">{topic.findings.filter(f => topic.differences.sourceUrls.includes(f.url)).map(f =>
          <li key={f.url}><a {...external} className="text-sm underline" href={f.url} lang="en">{f.authors} · {f.locator}</a></li>)}</ul>
      </div> : <p>{ui('No comparison recorded. Do not assume the sources agree.')}</p>}
  </div>;
}
