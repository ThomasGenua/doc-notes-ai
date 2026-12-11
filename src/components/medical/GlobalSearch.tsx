import { noteDisplayTitle } from '@/lib/noteTitle';
import { useAccountCapabilities } from '@/lib/accountCapabilities';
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
import { User, FileText, Calendar, Pill, FlaskConical, Plus, ExternalLink, History, Filter, X, Clock, Star, Bookmark } from "lucide-react";
import { api } from "@/lib/api/client";
import {
  loadSavedSearches,
  saveSearch as persistSavedSearch,
  removeSavedSearch as deleteSavedSearch,
  importLegacySavedSearches,
} from '@/lib/savedSearches';
import { useAuth } from "@/hooks/useAuth";
import { ViewType } from "@/types/medical";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { format, subDays } from "date-fns";

interface SearchResult {
  id: string;
  type: 'patient' | 'note' | 'appointment' | 'prescription' | 'lab' | 'immunization' | 'document';
  title: string;
  subtitle: string;
  date?: Date;
}

/**
 * Where each kind of result opens.
 *
 * A table rather than a switch so the set of destinations can be filtered.
 * Search reaches across the whole record — prescriptions, labs, immunizations,
 * documents — and most of those screens are not in the pilot, so a result that
 * looked like a way into the chart opened "not part of the pilot" instead.
 * Results that cannot be opened are no longer returned.
 *
 * Appointments open the daily schedule, not the full appointment form. The
 * form is still unreviewed and gated; the day's book is the pilot booking
 * path. Sending a hit at the form dropped it from search entirely.
 */
const VIEW_FOR_RESULT: Record<SearchResult['type'], ViewType> = {
  patient: 'notes',
  note: 'note-detail',
  appointment: 'daily-schedule',
  prescription: 'prescriptions',
  lab: 'labs',
  immunization: 'immunizations',
  document: 'documents',
};

/** The two that open a specific record rather than a list. Appointments land on the day's board. */
const RESULT_CARRIES_ID = new Set<SearchResult['type']>(['patient', 'note']);
const V1_SEARCH_RESULT_TYPES = new Set<SearchResult['type']>(['patient', 'note', 'appointment']);

interface SavedSearch {
  query: string;
  count: number;
  lastUsed: Date;
}

interface GlobalSearchProps {
  onNavigate: (view: ViewType, id?: string) => void;
  onNewNote?: () => void;
  onNewAppointment?: () => void;
  onNewPrescription?: () => void;
  /** When set with onOpenChange, search dialog is controlled from the header. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const SEARCH_HISTORY_KEY = 'ehr_search_history';

export function GlobalSearch({ onNavigate, onNewNote, onNewAppointment, onNewPrescription, open: openProp, onOpenChange }: GlobalSearchProps) {
  const { canOpenView } = useAccountCapabilities();
  const { user } = useAuth();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = openProp ?? uncontrolledOpen;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(open) : next;
    onOpenChange?.(value);
    if (openProp === undefined) setUncontrolledOpen(value);
  };
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [recentPatients, setRecentPatients] = useState<SearchResult[]>([]);
  const [searchHistory, setSearchHistory] = useState<string[]>([]);
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([]);
  const [showFilters, setShowFilters] = useState(false);
  const [dateFilter, setDateFilter] = useState<'all' | '7days' | '30days' | '90days'>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');

  // Search history stays in the browser: it is purged at sign-out and is a
  // convenience, not a record. Saved searches now live in Postgres — see
  // src/lib/savedSearches.ts for why that mattered.
  useEffect(() => {
    const history = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (history) setSearchHistory(JSON.parse(history));
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    void (async () => {
      // Carries the pre-migration browser copy across before the first read, so
      // a clinician does not open the panel to an empty list and re-save
      // everything by hand.
      await importLegacySavedSearches(user.id);
      setSavedSearches(await loadSavedSearches());
    })();
  }, [user?.id]);

  // Fetch recent patients on mount
  useEffect(() => {
    if (user) {
      fetchRecentPatients();
    }
  }, [user]);

  const fetchRecentPatients = async () => {
    if (!user) return;
    
    const { data } = await api
      .from('patients')
      .select('id, first_name, last_name, external_reference')
      .eq('physician_id', user.id)
      .is('archived_at', null)
      .order('updated_at', { ascending: false })
      .limit(5);

    if (data) {
      setRecentPatients(data.map(p => ({
        id: p.id,
        type: 'patient' as const,
        title: p.external_reference || `${p.first_name} ${p.last_name}`,
        subtitle: 'View patient notes',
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

  const addToHistory = (searchQuery: string) => {
    if (!searchQuery.trim()) return;
    const newHistory = [searchQuery, ...searchHistory.filter(h => h !== searchQuery)].slice(0, 5);
    setSearchHistory(newHistory);
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(newHistory));
  };

  const saveSearch = async (searchQuery: string) => {
    if (!user?.id) return;
    await persistSavedSearch(user.id, searchQuery);
    setSavedSearches(await loadSavedSearches());
  };

  const removeFromHistory = (searchQuery: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const newHistory = searchHistory.filter(h => h !== searchQuery);
    setSearchHistory(newHistory);
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(newHistory));
  };

  const removeSavedSearch = async (searchQuery: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!user?.id) return;
    // Optimistic so the chip disappears on click; the reload below reconciles.
    setSavedSearches(prev => prev.filter(s => s.query !== searchQuery));
    await deleteSavedSearch(user.id, searchQuery);
    setSavedSearches(await loadSavedSearches());
  };

  // Search function
  const search = useCallback(async (searchQuery: string) => {
    if (!user || !searchQuery.trim()) {
      setResults([]);
      return;
    }

    const searchTerm = `%${searchQuery}%`;
    const allResults: SearchResult[] = [];
    const dateStart = dateFilter === 'all' ? null : subDays(new Date(), Number.parseInt(dateFilter, 10));

    // Search patients
    if (typeFilter === 'all' || typeFilter === 'patient') {
      const { data: patients } = await api
        .from('patients')
        .select('id, first_name, last_name, external_reference, created_at')
        .eq('physician_id', user.id)
        .is('archived_at', null)
        .or(`first_name.ilike.${searchTerm},last_name.ilike.${searchTerm},external_reference.ilike.${searchTerm}`)
        .limit(5);

      if (patients) {
        allResults.push(...patients
          .filter(p => !dateStart || new Date(p.created_at) >= dateStart)
          .map(p => ({
            id: p.id,
            type: 'patient' as const,
            title: p.external_reference || `${p.first_name} ${p.last_name}`,
            subtitle: 'View patient notes',
            date: new Date(p.created_at),
          })));
      }
    }

    // Search notes
    if (typeFilter === 'all' || typeFilter === 'note') {
      let notesQuery = api
        .from('patient_notes')
        .select('id, patient_name, chief_complaint, created_at')
        .eq('physician_id', user.id)
        .or(`patient_name.ilike.${searchTerm},chief_complaint.ilike.${searchTerm}`)
        .limit(5);

      if (dateStart) {
        notesQuery = notesQuery.gte('created_at', dateStart.toISOString());
      }

      const { data: notes } = await notesQuery;

      if (notes) {
        allResults.push(...notes.map(n => ({
          id: n.id,
          type: 'note' as const,
          title: noteDisplayTitle(n.chief_complaint),
          subtitle: n.patient_name,
          date: new Date(n.created_at),
        })));
      }
    }

    // Search appointments
    if (typeFilter === 'all' || typeFilter === 'appointment') {
      let apptQuery = api
        .from('appointments')
        .select('id, patient_name, appointment_type, scheduled_at')
        .eq('physician_id', user.id)
        .ilike('patient_name', searchTerm)
        .limit(5);

      if (dateStart) {
        apptQuery = apptQuery.gte('scheduled_at', dateStart.toISOString());
      }

      const { data: appointments } = await apptQuery;

      if (appointments) {
        allResults.push(...appointments.map(a => ({
          id: a.id,
          type: 'appointment' as const,
          title: a.patient_name,
          subtitle: `${a.appointment_type} - ${new Date(a.scheduled_at).toLocaleDateString()}`,
          date: new Date(a.scheduled_at),
        })));
      }
    }

    // Search prescriptions
    if (typeFilter === 'prescription') {
      let rxQuery = api
        .from('prescriptions')
        .select('id, patient_name, medication_name, created_at')
        .eq('physician_id', user.id)
        .or(`patient_name.ilike.${searchTerm},medication_name.ilike.${searchTerm}`)
        .limit(5);

      if (dateStart) {
        rxQuery = rxQuery.gte('created_at', dateStart.toISOString());
      }

      const { data: prescriptions } = await rxQuery;

      if (prescriptions) {
        allResults.push(...prescriptions.map(p => ({
          id: p.id,
          type: 'prescription' as const,
          title: p.medication_name,
          subtitle: `For ${p.patient_name}`,
          date: new Date(p.created_at),
        })));
      }
    }

    // Search lab results
    if (typeFilter === 'lab') {
      let labQuery = api
        .from('lab_results')
        .select('id, patient_name, test_name, test_date')
        .eq('physician_id', user.id)
        .or(`patient_name.ilike.${searchTerm},test_name.ilike.${searchTerm}`)
        .limit(5);

      if (dateStart) {
        labQuery = labQuery.gte('test_date', dateStart.toISOString().split('T')[0]);
      }

      const { data: labs } = await labQuery;

      if (labs) {
        allResults.push(...labs.map(l => ({
          id: l.id,
          type: 'lab' as const,
          title: l.test_name,
          subtitle: `For ${l.patient_name}`,
          date: new Date(l.test_date),
        })));
      }
    }

    // Search immunizations
    if (typeFilter === 'immunization') {
      let immQuery = api
        .from('immunizations')
        .select('id, patient_name, vaccine_name, administered_date')
        .eq('physician_id', user.id)
        .or(`patient_name.ilike.${searchTerm},vaccine_name.ilike.${searchTerm}`)
        .limit(5);

      if (dateStart) {
        immQuery = immQuery.gte('administered_date', dateStart.toISOString().split('T')[0]);
      }

      const { data: immunizations } = await immQuery;

      if (immunizations) {
        allResults.push(...immunizations.map(i => ({
          id: i.id,
          type: 'immunization' as const,
          title: i.vaccine_name,
          subtitle: `For ${i.patient_name}`,
          date: new Date(i.administered_date),
        })));
      }
    }

    // Search documents
    if (typeFilter === 'document') {
      let docQuery = api
        .from('patient_documents')
        .select('id, patient_name, file_name, uploaded_at')
        .eq('physician_id', user.id)
        .or(`patient_name.ilike.${searchTerm},file_name.ilike.${searchTerm}`)
        .limit(5);

      if (dateStart) {
        docQuery = docQuery.gte('uploaded_at', dateStart.toISOString());
      }

      const { data: documents } = await docQuery;

      if (documents) {
        allResults.push(...documents.map(d => ({
          id: d.id,
          type: 'document' as const,
          title: d.file_name,
          subtitle: `For ${d.patient_name}`,
          date: new Date(d.uploaded_at),
        })));
      }
    }

    // Dropped rather than shown-and-refused. A search result is a promise that
    // clicking it goes somewhere, and offering one that lands on "not part of
    // the pilot" is worse than not finding it: the clinician concludes the
    // record exists and that they were blocked, when the screen is simply not
    // in this build.
    setResults(allResults.filter((result) => V1_SEARCH_RESULT_TYPES.has(result.type) && canOpenView(VIEW_FOR_RESULT[result.type])));
  }, [user, dateFilter, typeFilter, canOpenView]);

  useEffect(() => {
    const timer = setTimeout(() => {
      search(query);
    }, 300);

    return () => clearTimeout(timer);
  }, [query, search]);

  const handleSelect = (result: SearchResult) => {
    addToHistory(query);
    setOpen(false);
    setQuery("");
    
    const view = VIEW_FOR_RESULT[result.type];
    onNavigate(view, RESULT_CARRIES_ID.has(result.type) ? result.id : undefined);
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
      case 'immunization':
        return <FlaskConical className="w-4 h-4" />;
      case 'document':
        return <FileText className="w-4 h-4" />;
      default:
        return null;
    }
  };

  const activeFiltersCount = (dateFilter !== 'all' ? 1 : 0) + (typeFilter !== 'all' ? 1 : 0);

  // Results are already filtered by the server query; cmdk's own fuzzy filter
  // would hide them again (e.g. patient references like CASE-1234).
  return (
    <CommandDialog open={open} onOpenChange={setOpen} shouldFilter={false}>
      <div className="flex items-center border-b border-border px-3">
        <CommandInput 
          placeholder="Search patients, notes, appointments... (⌘K)" 
          value={query}
          onValueChange={setQuery}
          className="border-0"
        />
        <Button
          variant={showFilters ? "secondary" : "ghost"}
          size="sm"
          onClick={() => setShowFilters(!showFilters)}
          className="ml-2"
        >
          <Filter className="w-4 h-4" />
          {activeFiltersCount > 0 && (
            <Badge variant="secondary" className="ml-1 h-5 w-5 p-0 flex items-center justify-center">
              {activeFiltersCount}
            </Badge>
          )}
        </Button>
      </div>

      {/* Filters Panel */}
      {showFilters && (
        <div className="p-3 border-b border-border bg-muted/50 space-y-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-muted-foreground">Date:</span>
            {(['all', '7days', '30days', '90days'] as const).map(d => (
              <Button
                key={d}
                variant={dateFilter === d ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setDateFilter(d)}
              >
                {d === 'all' ? 'All time' : d === '7days' ? '7 days' : d === '30days' ? '30 days' : '90 days'}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-muted-foreground">Type:</span>
            {(['all', 'patient', 'note', 'appointment'] as const).map(t => (
              <Button
                key={t}
                variant={typeFilter === t ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setTypeFilter(t)}
              >
                {t === 'all' ? 'All' : t.charAt(0).toUpperCase() + t.slice(1) + 's'}
              </Button>
            ))}
          </div>
          {activeFiltersCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => { setDateFilter('all'); setTypeFilter('all'); }}
            >
              <X className="w-4 h-4 mr-1" />
              Clear filters
            </Button>
          )}
        </div>
      )}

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
            {canOpenView('prescription-form') && onNewPrescription && (
              <CommandItem onSelect={() => { setOpen(false); onNewPrescription(); }}>
                <Plus className="w-4 h-4 mr-2" />
                <span>New Prescription</span>
              </CommandItem>
            )}
          </CommandGroup>
        )}

        {/* Saved Searches - show when no query */}
        {!query && savedSearches.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Saved Searches">
              {savedSearches.slice(0, 3).map((saved) => (
                <CommandItem 
                  key={saved.query} 
                  onSelect={() => { setQuery(saved.query); saveSearch(saved.query); }}
                >
                  <Bookmark className="w-4 h-4 mr-2 text-primary" />
                  <span>{saved.query}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    used {saved.count}x
                  </span>
                  <button
                    onClick={(e) => removeSavedSearch(saved.query, e)}
                    className="ml-2 p-1 hover:bg-muted rounded"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {/* Search History - show when no query */}
        {!query && searchHistory.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Recent Searches">
              {searchHistory.map((historyItem) => (
                <CommandItem key={historyItem} onSelect={() => setQuery(historyItem)}>
                  <History className="w-4 h-4 mr-2 text-muted-foreground" />
                  <span>{historyItem}</span>
                  <button
                    onClick={(e) => removeFromHistory(historyItem, e)}
                    className="ml-auto p-1 hover:bg-muted rounded"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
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

        {/* Save current search option */}
        {query && results.length > 0 && !savedSearches.find(s => s.query === query) && (
          <CommandGroup>
            <CommandItem onSelect={() => { saveSearch(query); }}>
              <Star className="w-4 h-4 mr-2" />
              <span>Save this search</span>
            </CommandItem>
          </CommandGroup>
        )}
        
        {results.filter(r => r.type === 'patient').length > 0 && (
          <CommandGroup heading="Patients">
            {results.filter(r => r.type === 'patient').map((result) => (
              <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                {getIcon(result.type)}
                <div className="ml-2 flex-1">
                  <p className="font-medium">{result.title}</p>
                  <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                </div>
                {result.date && (
                  <span className="text-xs text-muted-foreground">
                    {format(result.date, 'MMM d')}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {results.filter(r => r.type === 'note').length > 0 && (
          <CommandGroup heading="Notes">
            {results.filter(r => r.type === 'note').map((result) => (
              <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                {getIcon(result.type)}
                <div className="ml-2 flex-1">
                  <p className="font-medium">{result.title}</p>
                  <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                </div>
                {result.date && (
                  <span className="text-xs text-muted-foreground">
                    {format(result.date, 'MMM d')}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {results.filter(r => r.type === 'appointment').length > 0 && (
          <CommandGroup heading="Appointments">
            {results.filter(r => r.type === 'appointment').map((result) => (
              <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                {getIcon(result.type)}
                <div className="ml-2 flex-1">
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
                <div className="ml-2 flex-1">
                  <p className="font-medium">{result.title}</p>
                  <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                </div>
                {result.date && (
                  <span className="text-xs text-muted-foreground">
                    {format(result.date, 'MMM d')}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {results.filter(r => r.type === 'lab').length > 0 && (
          <CommandGroup heading="Lab Results">
            {results.filter(r => r.type === 'lab').map((result) => (
              <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                {getIcon(result.type)}
                <div className="ml-2 flex-1">
                  <p className="font-medium">{result.title}</p>
                  <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                </div>
                {result.date && (
                  <span className="text-xs text-muted-foreground">
                    {format(result.date, 'MMM d')}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {results.filter(r => r.type === 'immunization').length > 0 && (
          <CommandGroup heading="Immunizations">
            {results.filter(r => r.type === 'immunization').map((result) => (
              <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                {getIcon(result.type)}
                <div className="ml-2 flex-1">
                  <p className="font-medium">{result.title}</p>
                  <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                </div>
                {result.date && (
                  <span className="text-xs text-muted-foreground">
                    {format(result.date, 'MMM d')}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {results.filter(r => r.type === 'document').length > 0 && (
          <CommandGroup heading="Documents">
            {results.filter(r => r.type === 'document').map((result) => (
              <CommandItem key={result.id} onSelect={() => handleSelect(result)}>
                {getIcon(result.type)}
                <div className="ml-2 flex-1">
                  <p className="font-medium">{result.title}</p>
                  <p className="text-sm text-muted-foreground">{result.subtitle}</p>
                </div>
                {result.date && (
                  <span className="text-xs text-muted-foreground">
                    {format(result.date, 'MMM d')}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
