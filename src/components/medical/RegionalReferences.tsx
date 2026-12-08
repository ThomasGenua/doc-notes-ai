import { useUiTranslation } from '@/hooks/useUiTranslation';
import { REFERENCE_LINKS, type ResourceRegion } from '@/lib/workspaceRegion';

export function RegionalReferences({ region }: { region: ResourceRegion }) {
  const ui = useUiTranslation();
  return <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
    {REFERENCE_LINKS[region].map(link => <li key={link.url}>
      <a className="text-primary underline underline-offset-4" href={link.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{ui(link.name)}</a>
    </li>)}
  </ul>;
}
