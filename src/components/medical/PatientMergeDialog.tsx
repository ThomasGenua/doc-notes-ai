import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AlertTriangle, User, Calendar, Phone, Mail, Merge, ArrowRight } from "lucide-react";
import { Patient } from "@/types/medical";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { format } from "date-fns";

interface PatientMergeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMergeComplete: () => void;
}

interface DuplicateGroup {
  patients: Patient[];
  matchReason: string;
}

export function PatientMergeDialog({ open, onOpenChange, onMergeComplete }: PatientMergeDialogProps) {
  const { user } = useAuth();
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<number | null>(null);
  const [primaryPatientId, setPrimaryPatientId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [merging, setMerging] = useState(false);

  useEffect(() => {
    if (open && user) {
      findDuplicates();
    }
  }, [open, user]);

  const findDuplicates = async () => {
    if (!user) return;
    setLoading(true);

    const { data: patients } = await supabase
      .from('patients')
      .select('*')
      .eq('physician_id', user.id);

    if (!patients) {
      setLoading(false);
      return;
    }

    const patientList: Patient[] = patients.map(p => ({
      id: p.id,
      firstName: p.first_name,
      lastName: p.last_name,
      dateOfBirth: p.date_of_birth ? new Date(p.date_of_birth) : undefined,
      gender: p.gender || undefined,
      phone: p.phone || undefined,
      email: p.email || undefined,
      address: p.address || undefined,
      allergies: p.allergies || [],
      medicalHistory: p.medical_history || [],
      currentMedications: p.current_medications || [],
      createdAt: new Date(p.created_at),
      updatedAt: new Date(p.updated_at),
    }));

    // Find potential duplicates
    const groups: DuplicateGroup[] = [];
    const processed = new Set<string>();

    for (let i = 0; i < patientList.length; i++) {
      if (processed.has(patientList[i].id)) continue;

      const matches: Patient[] = [patientList[i]];
      let matchReason = '';

      for (let j = i + 1; j < patientList.length; j++) {
        if (processed.has(patientList[j].id)) continue;

        const p1 = patientList[i];
        const p2 = patientList[j];

        // Check for same name
        if (p1.firstName.toLowerCase() === p2.firstName.toLowerCase() &&
            p1.lastName.toLowerCase() === p2.lastName.toLowerCase()) {
          matches.push(p2);
          matchReason = 'Same name';
          processed.add(p2.id);
          continue;
        }

        // Check for same DOB + similar name
        if (p1.dateOfBirth && p2.dateOfBirth &&
            p1.dateOfBirth.getTime() === p2.dateOfBirth.getTime() &&
            p1.lastName.toLowerCase() === p2.lastName.toLowerCase()) {
          matches.push(p2);
          matchReason = 'Same DOB + last name';
          processed.add(p2.id);
          continue;
        }

        // Check for same phone
        if (p1.phone && p2.phone && p1.phone === p2.phone) {
          matches.push(p2);
          matchReason = 'Same phone number';
          processed.add(p2.id);
          continue;
        }

        // Check for same email
        if (p1.email && p2.email && p1.email.toLowerCase() === p2.email.toLowerCase()) {
          matches.push(p2);
          matchReason = 'Same email';
          processed.add(p2.id);
          continue;
        }
      }

      if (matches.length > 1) {
        groups.push({ patients: matches, matchReason });
        processed.add(patientList[i].id);
      }
    }

    setDuplicates(groups);
    setLoading(false);
  };

  const handleMerge = async () => {
    if (selectedGroup === null || !primaryPatientId) return;
    setMerging(true);

    const group = duplicates[selectedGroup];
    const secondaryIds = group.patients.filter(p => p.id !== primaryPatientId).map(p => p.id);

    // Every table a duplicate patient's records can live in. Listed once so a
    // new clinical table is a one-line addition here rather than a silently
    // orphaned set of rows.
    const LINKED_TABLES = [
      'appointments', 'patient_notes', 'prescriptions', 'lab_results', 'vitals',
      'immunizations', 'patient_documents', 'patient_problems', 'care_gaps',
      'portal_messages',
    ] as const;

    try {
      // Move first, delete second, and ONLY delete if every move succeeded.
      //
      // This used to run each move unchecked and then delete the secondary
      // patient unchecked as well. A move that failed — a policy denial, a
      // constraint, a dropped connection — was followed by the delete anyway,
      // so the patient row went and their immunizations, documents and problems
      // went with it. The screen reported a successful merge. That is silent
      // destruction of clinical records, not a mis-worded toast.
      const failures: string[] = [];

      for (const secondaryId of secondaryIds) {
        for (const table of LINKED_TABLES) {
          const { error } = await supabase
            .from(table)
            .update({ patient_id: primaryPatientId })
            .eq('patient_id', secondaryId);
          if (error) failures.push(`${table}: ${error.message}`);
        }
      }

      if (failures.length > 0) {
        // Nothing is deleted. The merge is partially applied — some records now
        // point at the primary — which is recoverable, where a delete is not.
        toast.error('Merge stopped before deleting anything', {
          description:
            `${failures.length} record group(s) could not be moved, so the duplicate patients were kept. ` +
            `First problem: ${failures[0]}`,
        });
        setMerging(false);
        return;
      }

      for (const secondaryId of secondaryIds) {
        const { error } = await supabase.from('patients').delete().eq('id', secondaryId);
        if (error) {
          toast.error('Records were merged but a duplicate patient could not be removed', {
            description: `${error.message} — the chart is intact; remove the duplicate manually.`,
          });
          setMerging(false);
          return;
        }
      }

      toast.success(`Merged ${group.patients.length} patient records`);
      onMergeComplete();
      
      // Refresh duplicates list
      await findDuplicates();
      setSelectedGroup(null);
      setPrimaryPatientId('');
    } catch (error) {
      toast.error('Failed to merge patients');
      console.error(error);
    }

    setMerging(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Merge className="w-5 h-5 text-primary" />
            Merge Duplicate Patients
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="py-8 text-center text-muted-foreground">
            Scanning for duplicates...
          </div>
        ) : duplicates.length === 0 ? (
          <div className="py-8 text-center">
            <User className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
            <p className="text-lg font-medium">No Duplicates Found</p>
            <p className="text-muted-foreground">All patient records appear to be unique</p>
          </div>
        ) : (
          <ScrollArea className="max-h-[500px]">
            <div className="space-y-4 p-1">
              {duplicates.map((group, groupIndex) => (
                <Card 
                  key={groupIndex}
                  className={`p-4 cursor-pointer transition-colors ${
                    selectedGroup === groupIndex ? 'border-primary bg-primary/5' : 'hover:border-primary/50'
                  }`}
                  onClick={() => {
                    setSelectedGroup(groupIndex);
                    setPrimaryPatientId(group.patients[0].id);
                  }}
                >
                  <div className="flex items-center gap-2 mb-3">
                    <AlertTriangle className="w-4 h-4 text-warning" />
                    <Badge variant="outline">{group.matchReason}</Badge>
                    <span className="text-sm text-muted-foreground">
                      {group.patients.length} potential duplicates
                    </span>
                  </div>

                  {selectedGroup === groupIndex ? (
                    <RadioGroup value={primaryPatientId} onValueChange={setPrimaryPatientId}>
                      <p className="text-sm text-muted-foreground mb-2">
                        Select the primary record to keep (others will be merged into it):
                      </p>
                      {group.patients.map(patient => (
                        <div 
                          key={patient.id}
                          className={`flex items-center gap-3 p-3 rounded-lg border ${
                            primaryPatientId === patient.id ? 'border-primary bg-primary/5' : 'border-transparent'
                          }`}
                        >
                          <RadioGroupItem value={patient.id} id={patient.id} />
                          <Label htmlFor={patient.id} className="flex-1 cursor-pointer">
                            <div className="flex items-center gap-4">
                              <div className="w-10 h-10 rounded-full bg-accent flex items-center justify-center">
                                <User className="w-5 h-5" />
                              </div>
                              <div className="flex-1">
                                <p className="font-medium">{patient.firstName} {patient.lastName}</p>
                                <div className="flex items-center gap-4 text-sm text-muted-foreground">
                                  {patient.dateOfBirth && (
                                    <span className="flex items-center gap-1">
                                      <Calendar className="w-3 h-3" />
                                      {format(patient.dateOfBirth, 'MMM d, yyyy')}
                                    </span>
                                  )}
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
                              </div>
                              {primaryPatientId === patient.id && (
                                <Badge className="bg-primary">Primary</Badge>
                              )}
                            </div>
                          </Label>
                        </div>
                      ))}
                    </RadioGroup>
                  ) : (
                    <div className="flex items-center gap-2">
                      {group.patients.map((patient, i) => (
                        <div key={patient.id} className="flex items-center">
                          <div className="flex items-center gap-2 px-3 py-1 bg-muted rounded-full">
                            <User className="w-3 h-3" />
                            <span className="text-sm">{patient.firstName} {patient.lastName}</span>
                          </div>
                          {i < group.patients.length - 1 && (
                            <ArrowRight className="w-4 h-4 mx-1 text-muted-foreground" />
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          </ScrollArea>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {selectedGroup !== null && (
            <Button 
              variant="medical" 
              onClick={handleMerge}
              disabled={merging || !primaryPatientId}
            >
              {merging ? 'Merging...' : 'Merge Selected'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
