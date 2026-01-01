import { useState, useEffect } from 'react';
import { Search, Plus, Pill, Calendar, User, FileDown } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Prescription } from '@/types/medical';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { generatePrescriptionPdf } from '@/utils/pdfGenerator';
import { useToast } from '@/hooks/use-toast';

interface PrescriptionsListViewProps {
  onNewPrescription: () => void;
}

export function PrescriptionsListView({ onNewPrescription }: PrescriptionsListViewProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [prescriptions, setPrescriptions] = useState<Prescription[]>([]);
  const [loading, setLoading] = useState(true);

  const handleExportPDF = (rx: Prescription) => {
    generatePrescriptionPdf({
      prescription: rx,
      physicianName: 'Dr. Physician',
    });
    toast({
      title: 'PDF Generated',
      description: `Prescription for ${rx.patientName} opened for printing.`,
    });
  };

  useEffect(() => {
    if (user) {
      fetchPrescriptions();
    }
  }, [user]);

  const fetchPrescriptions = async () => {
    if (!user) return;
    
    const { data, error } = await supabase
      .from('prescriptions')
      .select('*')
      .eq('physician_id', user.id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching prescriptions:', error);
    } else {
      setPrescriptions(data?.map(p => ({
        id: p.id,
        patientId: p.patient_id || undefined,
        patientName: p.patient_name,
        medicationName: p.medication_name,
        dosage: p.dosage,
        frequency: p.frequency,
        duration: p.duration || undefined,
        quantity: p.quantity || undefined,
        refills: p.refills || 0,
        instructions: p.instructions || undefined,
        warnings: p.warnings || [],
        createdAt: new Date(p.created_at),
      })) || []);
    }
    setLoading(false);
  };

  const filteredPrescriptions = prescriptions.filter(
    (rx) =>
      rx.patientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      rx.medicationName.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header */}
      <div className="p-6 border-b border-border">
        <div className="flex items-center justify-between mb-4">
          <h1 className="text-xl font-semibold text-foreground">Prescriptions</h1>
          <Button variant="medical" onClick={onNewPrescription}>
            <Plus className="w-4 h-4" />
            New Prescription
          </Button>
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by patient or medication..."
            className="pl-10"
          />
        </div>
      </div>

      {/* Prescriptions List */}
      <div className="flex-1 overflow-y-auto p-6 scrollbar-thin">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-muted-foreground">Loading prescriptions...</div>
          </div>
        ) : filteredPrescriptions.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <div className="w-16 h-16 rounded-2xl bg-accent flex items-center justify-center mb-4">
              <Pill className="w-8 h-8 text-muted-foreground" />
            </div>
            <p className="text-muted-foreground">
              {prescriptions.length === 0
                ? 'No prescriptions yet. Create your first prescription.'
                : 'No prescriptions match your search.'}
            </p>
          </div>
        ) : (
          <div className="grid gap-3">
            {filteredPrescriptions.map((rx) => (
              <div
                key={rx.id}
                className="flex items-start gap-4 p-4 bg-card border border-border rounded-xl shadow-sm"
              >
                <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                  <Pill className="w-6 h-6 text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-medium text-foreground">
                    {rx.medicationName} {rx.dosage}
                  </h3>
                  <p className="text-sm text-muted-foreground">{rx.frequency}</p>
                  <div className="flex items-center gap-4 mt-2 text-sm text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <User className="w-3 h-3" />
                      {rx.patientName}
                    </span>
                    <span className="flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {rx.createdAt.toLocaleDateString()}
                    </span>
                    {rx.refills > 0 && (
                      <span className="px-2 py-0.5 bg-accent text-accent-foreground rounded-full text-xs">
                        {rx.refills} refill{rx.refills > 1 ? 's' : ''}
                      </span>
                    )}
                  </div>
                  {rx.warnings.length > 0 && (
                    <div className="flex gap-1 mt-2">
                      {rx.warnings.slice(0, 2).map((warning, i) => (
                        <span key={i} className="px-2 py-0.5 text-xs bg-destructive/10 text-destructive rounded-full truncate max-w-[200px]">
                          {warning}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <Button 
                  variant="ghost" 
                  size="icon" 
                  onClick={() => handleExportPDF(rx)}
                  title="Export PDF"
                >
                  <FileDown className="w-5 h-5 text-muted-foreground hover:text-foreground" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
