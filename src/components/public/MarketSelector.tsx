import { REFERENCE_LINKS, REGION_LABELS } from '@/lib/workspaceRegion';
import type { usePublicMarket } from '@/lib/publicRegion';
type Market = ReturnType<typeof usePublicMarket>;
const french = { CA: 'Canada', US: 'États-Unis', GB: 'Royaume-Uni', international: 'International' };
export function MarketSelector({
  market,
  fr,
  references = false,
}: {
  market: Market;
  fr: boolean;
  references?: boolean;
}) {
  const names = fr ? french : REGION_LABELS;
  return (
    <div className="my-4 space-y-2 text-sm">
      <label className="inline-flex flex-wrap items-center gap-2">
        {fr ? 'Région affichée' : 'Featured region'}
        <select
          className="rounded border bg-background px-2 py-1"
          value={market.selection}
          onChange={(event) => market.select(event.target.value as Market['selection'])}
        >
          <option value="auto">
            {fr ? 'Automatique' : 'Automatic'} · {names[market.automatic]}
          </option>
          {Object.entries(names).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {references && (
        <p>
          {fr ? 'Références cliniques' : 'Clinical references'} ·{' '}
          {REFERENCE_LINKS[market.region].map((item, i) => (
            <span key={item.url}>
              {i > 0 && ' · '}
              <a className="underline" href={item.url} target="_blank" rel="noreferrer">
                {item.name}
              </a>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
