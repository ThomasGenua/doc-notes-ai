import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { type ResourceRegion } from '@/lib/workspaceRegion';
import type { CommunityTemplate } from '@/lib/api/database.types';
import type { EditableTemplate } from './ScribeTemplateEditor';

export function CommunityTemplates({
  physicianId,
  templates,
  region,
  onAdopted,
}: {
  physicianId: string;
  templates: EditableTemplate[];
  region?: ResourceRegion;
  onAdopted: () => void;
}) {
  const ui = useUiTranslation();
  const regions: Record<ResourceRegion, string> = {
    CA: ui('Canada'),
    US: ui('United States'),
    GB: ui('United Kingdom'),
    international: ui('International'),
  };
  const states: Record<CommunityTemplate['state'], string> = {
    pending: ui('Pending review'),
    published: ui('Published'),
    withdrawn: ui('Withdrawn'),
    declined: ui('Declined'),
  };
  const client = useWorkflowClient('community:' + physicianId);
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState(''),
    [mine, setMine] = useState(false);
  const [items, setItems] = useState<CommunityTemplate[] | null>(null),
    [more, setMore] = useState(false);
  const [source, setSource] = useState(''),
    [specialty, setSpecialty] = useState(''),
    [market, setMarket] = useState<ResourceRegion>(region ?? 'international');
  const [agree, setAgree] = useState(false),
    [notice, setNotice] = useState('');
  const [includeInstructions, setIncludeInstructions] = useState(false);
  const selected = templates.find((t) => t.id === source);
  const reviewedInstructions =
    selected && includeInstructions
      ? {
          name: selected.name,
          headings: selected.sections.map((s) => s.heading.trim()),
          instructions: selected.sections.map((s) => s.instruction?.trim() ?? ''),
        }
      : undefined;
  function reset() {
    setItems(null);
    setMore(false);
    setNotice('');
  }
  async function browse(offset = 0) {
    const page = await client.run<{ items: CommunityTemplate[]; more: boolean }>(
      'community-templates/browse',
      { query, mine, offset, ...(filter && { region: filter }) },
    );
    if (page) {
      setItems(offset ? [...(items ?? []), ...page.items] : page.items);
      setMore(page.more);
    }
  }
  return (
    <details className="space-y-3">
      <summary className="font-medium">{ui('Community note templates')}</summary>
      <label className="block">
        {ui('Search templates by title, specialty or heading')}
        <input
          className="block w-full rounded border p-2"
          maxLength={120}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            reset();
          }}
        />
      </label>
      <label>
        {ui('Region')}{' '}
        <select
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            reset();
          }}
        >
          <option value="">{ui('All regions')}</option>
          {Object.entries(regions).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <input
          type="checkbox"
          checked={mine}
          onChange={(e) => {
            setMine(e.target.checked);
            reset();
          }}
        />{' '}
        {ui('My submissions')}
      </label>
      <Button variant="outline" disabled={client.busy} onClick={() => void browse()}>
        {ui('Search community library')}
      </Button>
      {items?.length === 0 && <p>{ui('No matching templates.')}</p>}
      {items?.map((item) => (
        <details key={item.id}>
          <summary>
            {item.name} · v{item.version} · {item.specialty}
          </summary>
          <p>
            {regions[item.region]} · {states[item.state]}
          </p>
          <ol className="list-decimal pl-5">
            {item.headings.map((h, index) => (
              <li key={h}>
                {h}
                {item.instructions?.[index] && (
                  <p className="whitespace-pre-wrap text-muted-foreground">{item.instructions[index]}</p>
                )}
              </li>
            ))}
          </ol>
          {item.state === 'published' && (
            <Button
              disabled={client.busy}
              onClick={async () => {
                if (await client.run('community-templates/adopt', { id: item.id })) {
                  setNotice(ui('Added to your personal templates.'));
                  onAdopted();
                }
              }}
            >
              {ui('Use this version')}
            </Button>
          )}
          {mine && ['published', 'pending'].includes(item.state) && (
            <Button
              variant="outline"
              disabled={client.busy}
              onClick={async () => {
                if (await client.run('community-templates/withdraw', { id: item.id })) await browse();
              }}
            >
              {ui('Withdraw from catalog')}
            </Button>
          )}
        </details>
      ))}
      {more && (
        <Button variant="outline" disabled={client.busy} onClick={() => void browse(items?.length)}>
          {ui('More templates')}
        </Button>
      )}
      <details className="space-y-2">
        <summary>{ui('Share a template')}</summary>
        <label className="block">
          {ui('My template')}{' '}
          <select
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              setIncludeInstructions(false);
              setAgree(false);
            }}
          >
            <option value="">{ui('Choose a template')}</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        {selected && (
          <p>
            {ui('Shared headings')} · {selected.sections.map((s) => s.heading).join(' · ')}
          </p>
        )}
        {selected?.sections.some((s) => s.instruction?.trim()) && (
          <label className="block">
            <input
              type="checkbox"
              checked={includeInstructions}
              onChange={(e) => {
                setIncludeInstructions(e.target.checked);
                setAgree(false);
              }}
            />{' '}
            {ui('Include the section instructions in this submission')}
          </label>
        )}
        {reviewedInstructions && (
          <ul>
            {reviewedInstructions.headings.map((heading, index) => (
              <li key={heading}>
                <strong>{heading}</strong>
                <p className="whitespace-pre-wrap">{reviewedInstructions.instructions[index]}</p>
              </li>
            ))}
          </ul>
        )}
        <label className="block">
          {ui('Specialty')}{' '}
          <input
            maxLength={80}
            value={specialty}
            onChange={(e) => {
              setSpecialty(e.target.value);
              setAgree(false);
            }}
          />
        </label>
        <label className="block">
          {ui('Intended region')}{' '}
          <select
            value={market}
            onChange={(e) => {
              setMarket(e.target.value as ResourceRegion);
              setAgree(false);
            }}
          >
            {Object.entries(regions).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          {reviewedInstructions
            ? ui(
                'I reviewed these instructions and have the right to share this template. It contains no patient information.',
              )
            : ui(
                'I have the right to share this title and these headings for other clinicians to copy. They contain no patient information.',
              )}
        </label>
        <Button
          disabled={!agree || !selected || specialty.trim().length < 2 || client.busy}
          onClick={async () => {
            if (
              await client.run('community-templates/submit', {
                sourceId: source,
                specialty,
                region: market,
                shareHeadings: true,
                shareInstructions: reviewedInstructions,
              })
            ) {
              setAgree(false);
              setNotice(ui('Submission received. Check My submissions for its review status.'));
            }
          }}
        >
          {ui('Submit for review')}
        </Button>
      </details>
      {notice && <p role="status">{notice}</p>}
      {client.error && <p role="alert">{client.error}</p>}
    </details>
  );
}
