import { useState, useEffect, useCallback } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AlertTriangle, User, Calendar, Phone, Mail, Merge, Lock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { toast } from "sonner";
import { format } from "date-fns";
import { fetchAllRows, type PageResult } from "@/lib/fetchAllRows";
import { parseCalendarDate } from "@/lib/calendarDate";
import {
  findDuplicateGroups,
  planMerge,
  type DuplicateCandidate,
  type DuplicateGroup,
  type MatchReason,
} from "@/lib/patientDuplicates";
import { countRecordsToMove, MERGE_COUNT_TABLES, type CountClient, type MergeCountKey, type MergeCounts } from "@/lib/patientMergeCounts";

interface PatientMergeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMergeComplete: () => void;
}

interface ScanRow {
  id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string | null;
  phone: string | null;
  email: string | null;
  legal_hold: boolean | null;
  created_at: string;
}

type Step = 'choose' | 'confirm';

export function PatientMergeDialog({ open, onOpenChange, onMergeComplete }: PatientMergeDialogProps) {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [keepId, setKeepId] = useState<string>('');
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [step, setStep] = useState<Step>('choose');
  const [loading, setLoading] = useState(false);
  const [scanFailed, setScanFailed] = useState(false);
  const [merging, setMerging] = useState(false);
  const [counts, setCounts] = useState<{ perPatient: Record<string, MergeCounts>; total: MergeCounts } | null>(null);
  const [countsFailed, setCountsFailed] = useState(false);

  const findDuplicates = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setScanFailed(false);

    // Every chart, not the first thousand: a duplicate pair split across the
    // cap would never be seen.
    const { data, error } = await fetchAllRows<ScanRow>((from, to) =>
      supabase
        .from('patients')
        .select('id, first_name, last_name, date_of_birth, phone, email, legal_hold, created_at')
        .eq('physician_id', user.id)
        .is('archived_at', null)
        .order('id')
        .range(from, to) as unknown as PromiseLike<PageResult<ScanRow>>,
    );

    if (error || !data) {
      setGroups([]);
      setScanFailed(true);
      setLoading(false);
      return;
    }

    const candidates: DuplicateCandidate[] = data.map((p) => ({
      id: p.id,
      firstName: p.first_name,
      lastName: p.last_name,
      dateOfBirth: parseCalendarDate(p.date_of_birth),
      phone: p.phone,
      email: p.email,
      legalHold: Boolean(p.legal_hold),
      createdAt: new Date(p.created_at),
    }));
    setGroups(findDuplicateGroups(candidates));
    setLoading(false);
  }, [user]);

  useEffect(() => {
    if (open && user) {
      setStep('choose');
      setSelectedKey(null);
      void findDuplicates();
    }
  }, [open, user, findDuplicates]);

  const selectedGroup = groups.find((g) => g.key === selectedKey) ?? null;
  const plan = selectedGroup ? planMerge(selectedGroup, keepId || null, ticked) : null;

  const chooseGroup = (group: DuplicateGroup) => {
    const keep = group.suggestedKeepId ?? '';
    setSelectedKey(group.key);
    setKeepId(keep);
    setTicked(new Set(group.members.filter((m) => m.tickedByDefault && m.patient.id !== keep).map((m) => m.patient.id)));
  };

  const changeKeep = (group: DuplicateGroup, id: string) => {
    setKeepId(id);
    // The chart just chosen to keep cannot also be merged away; the one it
    // replaces goes back to its default.
    setTicked(new Set(group.members.filter((m) => m.tickedByDefault && m.patient.id !== id).map((m) => m.patient.id)));
  };

  const toggle = (id: string, on: boolean) => {
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const duplicateIds = plan?.duplicateIds;
  const loadCounts = useCallback(async () => {
    if (!duplicateIds) return;
    setCounts(null);
    setCountsFailed(false);
    const result = await countRecordsToMove(supabase as unknown as CountClient, duplicateIds);
    if (result.error !== null) {
      setCountsFailed(true);
      return;
    }
    setCounts({ perPatient: result.perPatient, total: result.total });
  }, [duplicateIds]);

  const review = () => {
    setStep('confirm');
    void loadCounts();
  };

  const handleMerge = async () => {
    if (!plan || !selectedGroup) return;
    setMerging(true);

    let merged = 0;
    try {
      for (const duplicateId of plan.duplicateIds) {
        const { error } = await supabase.rpc('merge_patients', {
          p_keep: plan.keepId,
          p_duplicate: duplicateId,
          p_idempotency_key: `merge:${plan.keepId}:${duplicateId}`,
        });
        if (error) {
          toast.error(ui('Merge stopped'), { description: error.message });
          setMerging(false);
          // What already went through stays merged; the scan shows what is left.
          if (merged > 0) onMergeComplete();
          await findDuplicates();
          setStep('choose');
          setSelectedKey(null);
          return;
        }
        merged++;
      }

      toast.success(ui('Merged {count} patient records', { count: merged + 1 }));
      onMergeComplete();
      await findDuplicates();
      setStep('choose');
      setSelectedKey(null);
      setKeepId('');
      setTicked(new Set());
    } catch (error) {
      toast.error(ui('Failed to merge patients'));
      console.error(error);
    }

    setMerging(false);
  };

  const matchReasonLabel = (reason: MatchReason) => {
    switch (reason) {
      case 'name': return ui('Same name');
      case 'dob': return ui('Same date of birth');
      case 'noDob': return ui('No date of birth to confirm');
      case 'phone': return ui('Same phone number');
      case 'email': return ui('Same email');
    }
  };

  const countLabel = (key: MergeCountKey) => {
    switch (key) {
      case 'notes': return ui('Clinical Notes');
      case 'vitals': return ui('Vitals');
      case 'appointments': return ui('Appointments');
      case 'prescriptions': return ui('Prescriptions');
      case 'labResults': return ui('Lab results');
      case 'documents': return ui('Documents');
    }
  };

  const keeper = selectedGroup?.members.find((m) => m.patient.id === keepId)?.patient;
  const keeperName = keeper ? `${keeper.firstName} ${keeper.lastName}` : '';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Merge className="w-5 h-5 text-primary" />
            {ui('Merge Duplicate Patients')}
          </DialogTitle>
        </DialogHeader>

        {step === 'confirm' && selectedGroup && plan ? (
          <div className="space-y-4" data-testid="merge-confirmation">
            <p className="font-medium">{ui('Merge into {name}?', { name: keeperName })}</p>
            <p className="text-sm text-muted-foreground">
              {ui('Everything below moves to the chart you are keeping. The other charts are archived.')}
            </p>

            <div className="space-y-3">
              {plan.duplicateIds.map((id) => {
                const member = selectedGroup.members.find((m) => m.patient.id === id)!;
                const perChart = counts?.perPatient[id];
                return (
                  <Card key={id} className="p-3">
                    <p className="font-medium">{member.patient.firstName} {member.patient.lastName}</p>
                    {perChart ? (
                      <ul className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 text-sm">
                        {MERGE_COUNT_TABLES.map(([key]) => (
                          <li key={key} className="flex justify-between gap-2">
                            <span className="text-muted-foreground">{countLabel(key)}</span>
                            <span className="font-medium tabular-nums">{perChart[key]}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </Card>
                );
              })}
            </div>

            {countsFailed ? (
              <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                <span>{ui('Could not count the records that would move.')}</span>
                <Button size="sm" variant="outline" onClick={() => void loadCounts()}>{ui('Try again')}</Button>
              </div>
            ) : !counts ? (
              <p className="text-sm text-muted-foreground">{ui('Counting records...')}</p>
            ) : null}

            <p className="flex items-center gap-2 text-sm font-medium text-destructive">
              <AlertTriangle className="w-4 h-4" />
              {ui('This cannot be undone.')}
            </p>
          </div>
        ) : loading ? (
          <div className="py-8 text-center text-muted-foreground">
            {ui('Scanning for duplicates...')}
          </div>
        ) : scanFailed ? (
          <div role="alert" className="py-8 text-center space-y-3">
            <AlertTriangle className="w-10 h-10 mx-auto text-destructive" />
            <p className="font-medium">{ui('Could not scan for duplicates')}</p>
            <p className="text-sm text-muted-foreground">{ui('Your patient list could not be loaded, so nothing was checked.')}</p>
            <Button variant="outline" onClick={() => void findDuplicates()}>{ui('Try again')}</Button>
          </div>
        ) : groups.length === 0 ? (
          <div className="py-8 text-center">
            <User className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
            <p className="text-lg font-medium">{ui('No Duplicates Found')}</p>
            <p className="text-muted-foreground">{ui('All patient records appear to be unique')}</p>
          </div>
        ) : (
          <ScrollArea className="max-h-[500px]">
            <div className="space-y-4 p-1">
              {groups.map((group) => {
                const selected = selectedKey === group.key;
                return (
                  <Card
                    key={group.key}
                    className={`p-4 transition-colors ${selected ? 'border-primary bg-primary/5' : 'cursor-pointer hover:border-primary/50'}`}
                    onClick={() => { if (!selected) chooseGroup(group); }}
                  >
                    <div className="flex items-center gap-2 mb-3">
                      <AlertTriangle className="w-4 h-4 text-warning" />
                      <span className="text-sm text-muted-foreground">
                        {ui('{count} potential duplicates', { count: group.members.length })}
                      </span>
                    </div>

                    {selected ? (
                      <div className="space-y-2">
                        <p className="text-sm text-muted-foreground">
                          {ui('Choose the chart to keep, then tick the charts to merge into it. Nothing is merged unless you tick it.')}
                        </p>
                        <RadioGroup value={keepId} onValueChange={(id) => changeKeep(group, id)}>
                          {group.members.map((member) => {
                            const { patient } = member;
                            const isKeeper = keepId === patient.id;
                            const name = `${patient.firstName} ${patient.lastName}`;
                            return (
                              <div
                                key={patient.id}
                                className={`flex items-start gap-3 p-3 rounded-lg border ${isKeeper ? 'border-primary bg-primary/5' : 'border-border'} ${member.locked ? 'opacity-70' : ''}`}
                              >
                                <div className="flex flex-col gap-3 pt-1">
                                  <RadioGroupItem
                                    value={patient.id}
                                    id={`keep-${patient.id}`}
                                    disabled={member.locked}
                                    aria-label={ui('Keep {name}', { name })}
                                  />
                                  <Checkbox
                                    id={`merge-${patient.id}`}
                                    checked={!isKeeper && !member.locked && ticked.has(patient.id)}
                                    disabled={isKeeper || member.locked}
                                    onCheckedChange={(v) => toggle(patient.id, v === true)}
                                    aria-label={ui('Merge {name} into the kept chart', { name })}
                                  />
                                </div>
                                <div className="flex-1 space-y-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-medium">{name}</span>
                                    {isKeeper && <Badge className="bg-primary">{ui('Keep')}</Badge>}
                                    {member.locked && (
                                      <Badge variant="outline" className="gap-1">
                                        <Lock className="w-3 h-3" />
                                        {ui('On legal hold - cannot be merged')}
                                      </Badge>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-4 flex-wrap text-sm text-muted-foreground">
                                    <span className="flex items-center gap-1">
                                      <Calendar className="w-3 h-3" />
                                      {patient.dateOfBirth instanceof Date
                                        ? format(patient.dateOfBirth, 'MMM d, yyyy')
                                        : ui('No date of birth')}
                                    </span>
                                    {patient.phone && (
                                      <span className="flex items-center gap-1">
                                        <Phone className="w-3 h-3" />
                                        {patient.phone}
                                      </span>
                                    )}
                                    {patient.email && (
                                      <span className="flex items-center gap-1">
                                        <Mail className="w-3 h-3" />
                                        {patient.email}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex gap-1 flex-wrap">
                                    {member.reasons.map((reason) => (
                                      <Badge key={reason} variant={reason === 'noDob' ? 'destructive' : 'outline'}>
                                        {matchReasonLabel(reason)}
                                      </Badge>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </RadioGroup>
                        {group.suggestedKeepId === null && (
                          <p className="text-sm text-muted-foreground">
                            {ui('Fewer than two of these charts can be merged.')}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 flex-wrap">
                        {group.members.map((member) => (
                          <div key={member.patient.id} className="flex items-center gap-2 px-3 py-1 bg-muted rounded-full">
                            <User className="w-3 h-3" />
                            <span className="text-sm">{member.patient.firstName} {member.patient.lastName}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          </ScrollArea>
        )}

        <DialogFooter>
          {step === 'confirm' ? (
            <>
              <Button variant="outline" onClick={() => setStep('choose')} disabled={merging}>
                {ui('Back')}
              </Button>
              <Button variant="destructive" onClick={handleMerge} disabled={merging || !counts || !plan}>
                {merging ? ui('Merging...') : ui('Confirm merge')}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {ui('Close')}
              </Button>
              {selectedGroup !== null && (
                <Button variant="medical" onClick={review} disabled={!plan}>
                  {ui('Review merge')}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
