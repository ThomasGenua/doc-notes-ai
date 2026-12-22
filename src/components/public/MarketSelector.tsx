import { REFERENCE_LINKS, REGION_LABELS } from '@/lib/workspaceRegion';
import type { usePublicMarket } from '@/lib/publicRegion';
type Market = ReturnType<typeof usePublicMarket>;
const french = { CA: 'Canada', US: 'États-Unis', GB: 'Royaume-Uni', international: 'International' };
export function MarketSelector({
  market,
  fr,
}: {
  market: Market;
  fr: boolean;
}) {
  const names = fr ? french : REGION_LABELS;
  return (
      <label className="inline-flex max-w-full flex-wrap items-center gap-2 text-sm">
        {fr ? 'Région affichée' : 'Featured region'}
        <select
          className="min-h-10 max-w-full rounded-md border bg-background px-2 py-1"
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
  );
}

export function RegionReferences({ region }: { region: Market['region'] }) {
  return (
    <ul className="mt-3 space-y-2 text-sm text-primary">
      {REFERENCE_LINKS[region].map(item => (
        <li key={item.url}>
          <a className="underline underline-offset-4" href={item.url} target="_blank" rel="noreferrer">{item.name}</a>
        </li>
      ))}
    </ul>
  );
}
