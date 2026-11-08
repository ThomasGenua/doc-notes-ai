import { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2, Zap } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useSmartPhrases } from '@/hooks/useSmartPhrases';
import { phraseProblem, type SmartPhrase } from '@/lib/smartPhrases';
import { toast } from 'sonner';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When given, each phrase gets an Insert button that puts it in the note. */
  onInsert?: (phrase: SmartPhrase) => void;
}

interface Draft {
  id?: string;
  trigger: string;
  expansion: string;
}

export function SmartPhrasesDialog({ open, onOpenChange, onInsert }: Props) {
  const ui = useUiTranslation();
  const { phrases, own, loadFailed, save, remove } = useSmartPhrases();
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return phrases;
    return phrases.filter((p) => p.trigger.includes(q) || p.expansion.toLowerCase().includes(q));
  }, [phrases, search]);

  const startEdit = (p: SmartPhrase) => {
    // Editing a starter makes the doctor's own copy under the same shortcut.
    const mine = own.find((o) => o.trigger === p.trigger);
    setDraft({ id: mine?.id, trigger: p.trigger, expansion: p.expansion });
  };

  const submit = async () => {
    if (!draft) return;
    setBusy(true);
    const problem = await save(draft.trigger, draft.expansion, draft.id);
    setBusy(false);
    if (problem) {
      toast.error(ui(problem));
      return;
    }
    toast.success(ui('Shortcut saved'));
    setDraft(null);
  };

  const del = async (id: string) => {
    const problem = await remove(id);
    if (problem) toast.error(ui(problem));
    else toast.success(ui('Shortcut deleted'));
  };

  const draftProblem = draft ? phraseProblem(draft.trigger, draft.expansion) : null;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) setDraft(null); onOpenChange(o); }}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Zap className="w-5 h-5 text-primary" />
            {ui('Smart phrases')}
          </DialogTitle>
          <DialogDescription>
            {ui('Type a shortcut like .htn in a note and press Space, Tab or Enter to expand it. *** marks a blank to fill in: press F2 to jump to the next one. A note with blanks left cannot be signed.')}
          </DialogDescription>
        </DialogHeader>

        {draft ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="phrase-trigger">{ui('Shortcut')}</Label>
              <Input
                id="phrase-trigger"
                value={draft.trigger}
                onChange={(e) => setDraft({ ...draft, trigger: e.target.value })}
                placeholder=".copd"
                className="font-mono"
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="phrase-expansion">{ui('Expands into')}</Label>
              <Textarea
                id="phrase-expansion"
                value={draft.expansion}
                onChange={(e) => setDraft({ ...draft, expansion: e.target.value })}
                placeholder={ui('COPD follow-up. Inhaler technique: ***')}
                className="min-h-[180px] text-sm"
              />
            </div>
            {draftProblem && (draft.trigger || draft.expansion) && (
              <p className="text-sm text-muted-foreground">{ui(draftProblem)}</p>
            )}
            <div className="flex gap-2 justify-end">
              <Button variant="ghost" onClick={() => setDraft(null)}>{ui('Cancel')}</Button>
              <Button onClick={() => void submit()} disabled={busy || Boolean(draftProblem)}>{ui('Save shortcut')}</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={ui('Search shortcuts')}
                aria-label={ui('Search shortcuts')}
              />
              <Button onClick={() => setDraft({ trigger: '', expansion: '' })} className="gap-2 shrink-0">
                <Plus className="w-4 h-4" />{ui('New shortcut')}
              </Button>
            </div>
            {loadFailed && (
              <p className="text-sm text-muted-foreground">{ui('Your own shortcuts could not be loaded. The starter ones still work.')}</p>
            )}
            <ul className="space-y-2">
              {shown.map((p) => (
                <li key={p.trigger} className="rounded-lg border border-border p-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="font-mono text-sm font-medium text-primary">{p.trigger}</code>
                    <Badge variant="outline" className="text-xs">{ui(p.builtIn ? 'Starter' : 'Yours')}</Badge>
                    <div className="ml-auto flex gap-1">
                      {onInsert && (
                        <Button size="sm" variant="outline" onClick={() => { onInsert(p); onOpenChange(false); }}>{ui('Insert')}</Button>
                      )}
                      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => startEdit(p)}
                        aria-label={ui(p.builtIn ? 'Customize {trigger}' : 'Edit {trigger}', { trigger: p.trigger })}>
                        <Pencil className="w-4 h-4" />
                      </Button>
                      {!p.builtIn && p.id && (
                        <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive hover:text-destructive"
                          onClick={() => void del(p.id!)} aria-label={ui('Delete {trigger}', { trigger: p.trigger })}>
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                  <p className="text-sm text-muted-foreground whitespace-pre-line line-clamp-4 break-words">{p.expansion}</p>
                </li>
              ))}
              {shown.length === 0 && (
                <li className="text-sm text-muted-foreground py-6 text-center">{ui('No shortcuts match.')}</li>
              )}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
