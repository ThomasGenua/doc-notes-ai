import { useState, useEffect, useCallback } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { User, FileText, Calendar, Pill, FlaskConical, Plus, ExternalLink } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { ViewType } from "@/types/medical";
import { Button } from "@/components/ui/button";

interface SearchResult {
  id: string;
  type: 'patient' | 'note' | 'appointment' | 'prescription' | 'lab';
  title: string;
  subtitle: string;
}

interface GlobalSearchProps {
  onNavigate: (view: ViewType, id?: string) => void;
  onNewNote?: () => void;
  onNewAppointment?: () => void;
  onNewPrescription?: () => void;
}

export function GlobalSearch({ onNavigate, onNewNote, onNewAppointment, onNewPrescription }: GlobalSearchProps) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [recentPatients, setRecentPatients] = useState<SearchResult[]>([]);

  // Fetch recent patients on mount
  useEffect(() => {
    if (user) {
      fetchRecentPatients();
    }
  }, [user]);

  const fetchRecentPatients = async () => {
    if (!user) return;
    
    const { data } = await supabase
      .from('patients')
      .select('id, first_name, last_name, phone')
      .eq('physician_id', user.id)
      .order('updated_at', { ascending: false })
      .limit(5);

    if (data) {
      setRecentPatients(data.map(p => ({
        id: p.id,
        type: 'patient' as const,
        title: `${p.first_name} ${p.last_name}`,
        subtitle: p.phone || 'Patient',
      })));
    }
  };

  // Keyboard shortcut
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((open) => !open);
      }
    };

    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  // Search function
  const search = useCallback(async (searchQuery: string) => {
    if (!user || !searchQuery.trim()) {
      setResults([]);
      return;
    }

    const searchTerm = `%${searchQuery}%`;
    const allResults: SearchResult[] = [];

    // Search patients
    const { data: patients } = await supabase
      .from('patients')
      .select('id, first_name, last_name, phone')
      .eq('physician_id', user.id)
      .or(`first_name.ilike.${searchTerm},last_name.ilike.${searchTerm}`)
      .limit(5);

    if (patients) {
      allResults.push(...patients.map(p => ({
        id: p.id,
        type: 'patient' as const,
        title: `${p.first_name} ${p.last_name}`,
        subtitle: p.phone || 'Patient',
      })));
    }

    // Search notes
    const { data: notes } = await supabase
      .from('patient_notes')
      .select('id, patient_name, chief_complaint')
      .eq('physician_id', user.id)
      .or(`patient_name.ilike.${searchTerm},chief_complaint.ilike.${searchTerm}`)
      .limit(5);

    if (notes) {
      allResults.push(...notes.map(n => ({
        id: n.id,
        type: 'note' as const,
        title: n.patient_name,
        subtitle: n.chief_complaint || 'Clinical note',
      })));
    }

    // Search appointments
    const { data: appointments } = await supabase
      .from('appointments')
      .select('id, patient_name, appointment_type, scheduled_at')
      .eq('physician_id', user.id)
      .ilike('patient_name', searchTerm)
      .limit(5);

    if (appointments) {
      allResults.push(...appointments.map(a => ({
        id: a.id,
        type: 'appointment' as const,
        title: a.patient_name,
        subtitle: `${a.appointment_type} - ${new Date(a.scheduled_at).toLocaleDateString()}`,
      })));
    }

    // Search prescriptions
    const { data: prescriptions } = await supabase
      .from('prescriptions')
      .select('id, patient_name, medication_name')
      .eq('physician_id', user.id)
      .or(`patient_name.ilike.${searchTerm},medication_name.ilike.${searchTerm}`)
      .limit(5);

    if (prescriptions) {
      allResults.push(...prescriptions.map(p => ({
        id: p.id,
        type: 'prescription' as const,
        title: p.medication_name,
        subtitle: `For ${p.patient_name}`,
      })));
    }

    // Search lab results
    const { data: labs } = await supabase
      .from('lab_results')
      .select('id, patient_name, test_name')
      .eq('physician_id', user.id)
      .or(`patient_name.ilike.${searchTerm},test_name.ilike.${searchTerm}`)
      .limit(5);

    if (labs) {
      allResults.push(...labs.map(l => ({
        id: l.id,
        type: 'lab' as const,
        title: l.test_name,
        subtitle: `For ${l.patient_name}`,
      })));
    }

    setResults(allResults);
  }, [user]);

  useEffect(() => {
    const timer = setTimeout(() => {
      search(query);
    }, 300);

    return () => clearTimeout(timer);
  }, [query, search]);

  const handleSelect = (result: SearchResult) => {
    setOpen(false);
    setQuery("");
    
    switch (result.type) {
      case 'patient':
        onNavigate('patient-detail', result.id);
        break;
      case 'note':
        onNavigate('note-detail', result.id);
        break;
      case 'appointment':
        onNavigate('appointment-form', result.id);
        break;
      case 'prescription':
        onNavigate('prescriptions');
        break;
      case 'lab':
        onNavigate('labs');
        break;
    }
  };

  const getIcon = (type: string) => {
    switch (type) {
      case 'patient':
        return <User className="w-4 h-4" />;
      case 'note':
        return <FileText className="w-4 h-4" />;
      case 'appointment':
        return <Calendar className="w-4 h-4" />;
      case 'prescription':
        return <Pill className="w-4 h-4" />;
      case 'lab':
        return <FlaskConical className="w-4 h-4" />;
      default:
        return null;
    }
  };

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput 
        placeholder="Search patients, notes, appointments... (⌘K)" 
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>

        {/* Quick Actions - show when no query */}
        {!query && (
          <CommandGroup heading="Quick Actions">
            {onNewNote && (
              <CommandItem onSelect={() => { setOpen(false); onNewNote(); }}>
                <Plus className="w-4 h-4 mr-2" />
                <span>New Note</span>
              </CommandItem>
            )}
            {onNewAppointment && (
              <CommandItem onSelect={() => { setOpen(false); onNewAppointment(); }}>
                <Plus className="w-4 h-4 mr-2" />
                <span>New Appointment</span>
              </CommandItem>
            )}
            {onNewPrescription && (
              <CommandItem onSelect={() => { setOpen(false); onNewPrescription(); }}>
                <Plus className="w-4 h-4 mr-2" />
                <span>New Prescription</span>
              </CommandItem>
            )}
          </CommandGroup>
        )}

        {/* Recent Patients - show when no query */}
        {!query && recentPatients.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Recent Patients">
              {recentPatients.map((result) => (
                <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                  {getIcon(result.type)}
                  <div className="ml-2 flex-1">
                    <p className="font-medium">{result.title}</p>
                    <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                  </div>
                  <ExternalLink className="w-3 h-3 text-muted-foreground" />
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
        
        {results.filter(r => r.type === 'patient').length > 0 && (
          <CommandGroup heading="Patients">
            {results.filter(r => r.type === 'patient').map((result) => (
              <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                {getIcon(result.type)}
                <div className="ml-2">
                  <p className="font-medium">{result.title}</p>
                  <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {results.filter(r => r.type === 'note').length > 0 && (
          <CommandGroup heading="Notes">
            {results.filter(r => r.type === 'note').map((result) => (
              <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                {getIcon(result.type)}
                <div className="ml-2">
                  <p className="font-medium">{result.title}</p>
                  <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {results.filter(r => r.type === 'appointment').length > 0 && (
          <CommandGroup heading="Appointments">
            {results.filter(r => r.type === 'appointment').map((result) => (
              <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                {getIcon(result.type)}
                <div className="ml-2">
                  <p className="font-medium">{result.title}</p>
                  <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {results.filter(r => r.type === 'prescription').length > 0 && (
          <CommandGroup heading="Prescriptions">
            {results.filter(r => r.type === 'prescription').map((result) => (
              <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                {getIcon(result.type)}
                <div className="ml-2">
                  <p className="font-medium">{result.title}</p>
                  <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {results.filter(r => r.type === 'lab').length > 0 && (
          <CommandGroup heading="Lab Results">
            {results.filter(r => r.type === 'lab').map((result) => (
              <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                {getIcon(result.type)}
                <div className="ml-2">
                  <p className="font-medium">{result.title}</p>
                  <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
