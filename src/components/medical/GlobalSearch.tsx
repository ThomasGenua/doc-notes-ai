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
import { User, FileText, Calendar, Pill, FlaskConical, Plus, History, Filter, X, Star, Bookmark } from "lucide-react";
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
import { clinicianSearchPattern } from "@/lib/clinicianSearch";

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
 * Charts open the patient record. Appointments open the day-at-a-glance
 * calendar. A query shorter than two characters is not sent: `%` and a
 * single letter would otherwise match every chart.
 */
const VIEW_FOR_RESULT: Record<SearchResult['type'], ViewType> = {
  patient: 'patient-detail',
  note: 'note-detail',
  appointment: 'appointment-calendar',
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

  const getDateFilterStart = (): Date | null => {
    switch (dateFilter) {
      case '7days': return subDays(new Date(), 7);
      case '30days': return subDays(new Date(), 30);
      case '90days': return subDays(new Date(), 90);
      default: return null;
    }
  };

  // Search function
  const search = useCallback(async (searchQuery: string) => {
    const pattern = clinicianSearchPattern(searchQuery);
    if (!user || !pattern) {
      setResults([]);
      return;
    }

    const allResults: SearchResult[] = [];
    const dateStart = getDateFilterStart();

    const matches = async (
      table: string,
      columns: string[],
      select: string,
      map: (row: Record<string, string | null>) => SearchResult,
      options?: { dateColumn?: string; dateValue?: string; archived?: boolean },
    ) => {
      const seen = new Set<string>();
      for (const column of columns) {
        let query = api.from(table).select(select).eq('physician_id', user.id).ilike(column, pattern);
        if (options?.archived) query = query.is('archived_at', null);
        if (options?.dateColumn && options.dateValue) query = query.gte(options.dateColumn, options.dateValue);
        const { data } = await query.limit(5);
        for (const row of data ?? []) {
          const item = map(row);
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          allResults.push(item);
        }
      }
    };

    if (typeFilter === 'all' || typeFilter === 'patient') {
      await matches(
        'patients',
        ['first_name', 'last_name'],
        'id, first_name, last_name, phone, created_at',
        (p) => ({
          id: p.id,
          type: 'patient' as const,
          title: `${p.first_name} ${p.last_name}`.trim(),
          subtitle: p.phone || 'Chart',
          date: new Date(p.created_at),
        }),
        {
          archived: true,
          dateColumn: dateStart ? 'created_at' : undefined,
          dateValue: dateStart ? dateStart.toISOString() : undefined,
        },
      );
    }

    // Search notes
    if (typeFilter === 'all' || typeFilter === 'note') {
      await matches(
        'patient_notes',
        ['patient_name', 'chief_complaint'],
        'id, patient_name, chief_complaint, created_at',
        (n) => ({
          id: n.id,
          type: 'note' as const,
          title: n.patient_name,
          subtitle: n.chief_complaint || 'Consultation note',
          date: new Date(n.created_at),
        }),
        {
          dateColumn: dateStart ? 'created_at' : undefined,
          dateValue: dateStart ? dateStart.toISOString() : undefined,
        },
      );
    }

    // Search appointments
    if (typeFilter === 'all' || typeFilter === 'appointment') {
      await matches(
        'appointments',
        ['patient_name'],
        'id, patient_name, appointment_type, scheduled_at',
        (a) => ({
          id: a.id,
          type: 'appointment' as const,
          title: a.patient_name,
          subtitle: `${a.appointment_type} - ${new Date(a.scheduled_at).toLocaleDateString()}`,
          date: new Date(a.scheduled_at),
        }),
        {
          dateColumn: dateStart ? 'scheduled_at' : undefined,
          dateValue: dateStart ? dateStart.toISOString() : undefined,
        },
      );
    }

    if (typeFilter === 'prescription') {
      await matches(
        'prescriptions',
        ['patient_name', 'medication_name'],
        'id, patient_name, medication_name, created_at',
        (p) => ({
          id: p.id,
          type: 'prescription' as const,
          title: p.medication_name,
          subtitle: `For ${p.patient_name}`,
          date: new Date(p.created_at),
        }),
        { dateColumn: dateStart ? 'created_at' : undefined, dateValue: dateStart ? dateStart.toISOString() : undefined },
      );
    }

    if (typeFilter === 'lab') {
      const day = dateStart ? dateStart.toISOString().split('T')[0] : undefined;
      await matches(
        'lab_results',
        ['patient_name', 'test_name'],
        'id, patient_name, test_name, test_date',
        (l) => ({
          id: l.id,
          type: 'lab' as const,
          title: l.test_name,
          subtitle: `For ${l.patient_name}`,
          date: new Date(l.test_date),
        }),
        { dateColumn: day ? 'test_date' : undefined, dateValue: day },
      );
    }

    if (typeFilter === 'immunization') {
      const day = dateStart ? dateStart.toISOString().split('T')[0] : undefined;
      await matches(
        'immunizations',
        ['patient_name', 'vaccine_name'],
        'id, patient_name, vaccine_name, administered_date',
        (i) => ({
          id: i.id,
          type: 'immunization' as const,
          title: i.vaccine_name,
          subtitle: `For ${i.patient_name}`,
          date: new Date(i.administered_date),
        }),
        { dateColumn: day ? 'administered_date' : undefined, dateValue: day },
      );
    }

    if (typeFilter === 'document') {
      await matches(
        'patient_documents',
        ['patient_name', 'file_name'],
        'id, patient_name, file_name, uploaded_at',
        (d) => ({
          id: d.id,
          type: 'document' as const,
          title: d.file_name,
          subtitle: `For ${d.patient_name}`,
          date: new Date(d.uploaded_at),
        }),
        { dateColumn: dateStart ? 'uploaded_at' : undefined, dateValue: dateStart ? dateStart.toISOString() : undefined },
      );
    }

    // Dropped rather than shown-and-refused. A search result is a promise that
    // clicking it goes somewhere, and offering one that lands on "not part of
    // the pilot" is worse than not finding it: the clinician concludes the
    // record exists and that they were blocked, when the screen is simply not
    // in this build.
    setResults(allResults.filter((result) => V1_SEARCH_RESULT_TYPES.has(result.type)));
  }, [user, dateFilter, typeFilter]);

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

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <div className="flex items-center border-b border-border px-3">
        <CommandInput 
          placeholder="Search charts, notes, and schedule… (⌘K)" 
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
            {onNewPrescription && (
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
          <CommandGroup heading="Charts">
            {results.filter(r => r.type === 'patient').map((result) => (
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
