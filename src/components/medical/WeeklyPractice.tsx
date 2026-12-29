import type { PersonalWeek } from '@/lib/api/database.types';
import { useUiTranslation } from '@/hooks/useUiTranslation';

export function WeeklyPractice({ weeks }: { weeks: PersonalWeek[] }) {
  const ui = useUiTranslation();
  const [before, latest] = weeks;
  if (!before || !latest) return null;
  const rows: [string, (w: PersonalWeek) => number | null][] = [
    [ui('Signed notes'), (w) => w.signed],
    [ui('Assisted notes'), (w) => w.assisted],
    [ui('Timed notes'), (w) => w.timed],
    [ui('Review minutes per timed note'), (w) => w.reviewMinutes],
    [ui('Tasks due then and still open'), (w) => w.outstanding],
  ];
  if (latest.unbilled != null && before.unbilled != null)
    rows.push([ui('Signed without billing decision'), (w) => w.unbilled]);
  return (
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer font-semibold">{ui('My last two complete weeks')}</summary>
      <div className="my-3 overflow-x-auto">
        <table className="w-full text-right text-sm tabular-nums">
          <thead>
            <tr>
              <th className="pr-3 text-left">{ui('Week ending')}</th>
              <th className="whitespace-nowrap px-2">{before.through}</th>
              <th className="whitespace-nowrap px-2">{latest.through}</th>
              <th>{ui('Change')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, pick]) => {
              const a = pick(before),
                b = pick(latest);
              const delta = a == null || b == null ? null : Math.round((b - a) * 10) / 10;
              return (
                <tr className="border-t" key={label}>
                  <th scope="row" className="py-2 pr-3 text-left font-normal">
                    {label}
                  </th>
                  <td className="px-2 text-muted-foreground">{a ?? '—'}</td>
                  <td className="px-2 font-semibold">{b ?? '—'}</td>
                  <td>{delta === null ? '—' : delta > 0 ? '+' + delta : delta}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {ui('Only you see this comparison. Each period covers seven clinic days and excludes today.')}
      </p>
    </details>
  );
}
