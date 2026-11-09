import { useEffect, useState } from 'react';
import { LockKeyhole } from 'lucide-react';
import { api } from '@/lib/api/client';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { DIRECTIVE_LABELS, activeDirectives, type DirectiveKind } from '@/lib/privacyRules';

interface Row { id: string; directive: DirectiveKind; scope: string; effective_on: string; withdrawn_on: string | null }

/**
 * A warning on the chart while a consent directive is in force, so nobody
 * sends a withheld record to another provider by mistake. Shows nothing when
 * there is none, or when the lookup fails (the server may not have the table
 * yet) — this is a reminder, not the enforcement.
 */
export function ConsentDirectiveBanner({ patientId }: { patientId: string }) {
  const ui = useUiTranslation();
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    let live = true;
    void api.from('consent_directives').select('id, directive, scope, effective_on, withdrawn_on').eq('patient_id', patientId)
      .then(({ data, error }) => {
        if (live) setRows(error || !data ? [] : activeDirectives(data as Row[], new Date().toLocaleDateString('en-CA')));
      });
    return () => { live = false; };
  }, [patientId]);
  if (!rows.length) return null;
  return (
    <div role="status" className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm space-y-1">
      <p className="font-medium flex items-center gap-2"><LockKeyhole className="w-4 h-4 shrink-0" />{ui('Consent directive in force — check before sharing this record')}</p>
      {rows.map((r) => (
        <p key={r.id} className="break-words">
          {ui(DIRECTIVE_LABELS[r.directive] ?? r.directive)}: {r.scope}
        </p>
      ))}
    </div>
  );
}
