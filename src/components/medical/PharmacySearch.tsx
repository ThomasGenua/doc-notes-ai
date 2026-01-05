import { useState, useEffect } from 'react';
import { Search, MapPin, Phone, Clock, Star, Check } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface Pharmacy {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  fax?: string;
  hours?: string;
  is24Hour?: boolean;
  isPreferred?: boolean;
}

// Sample pharmacy database
const PHARMACIES: Pharmacy[] = [
  { id: '1', name: 'CVS Pharmacy', address: '123 Main St', city: 'Springfield', state: 'IL', zip: '62701', phone: '555-0001', fax: '555-0002', hours: '8AM-10PM', is24Hour: false },
  { id: '2', name: 'Walgreens', address: '456 Oak Ave', city: 'Springfield', state: 'IL', zip: '62702', phone: '555-0003', fax: '555-0004', hours: '24 Hours', is24Hour: true },
  { id: '3', name: 'Walmart Pharmacy', address: '789 Commerce Blvd', city: 'Springfield', state: 'IL', zip: '62703', phone: '555-0005', fax: '555-0006', hours: '9AM-9PM' },
  { id: '4', name: 'Rite Aid', address: '321 Elm St', city: 'Springfield', state: 'IL', zip: '62701', phone: '555-0007', fax: '555-0008', hours: '8AM-9PM' },
  { id: '5', name: 'Costco Pharmacy', address: '555 Warehouse Way', city: 'Springfield', state: 'IL', zip: '62704', phone: '555-0009', fax: '555-0010', hours: '10AM-7PM' },
  { id: '6', name: 'Target Pharmacy', address: '888 Shopping Center Dr', city: 'Springfield', state: 'IL', zip: '62702', phone: '555-0011', fax: '555-0012', hours: '9AM-9PM' },
  { id: '7', name: 'Kroger Pharmacy', address: '222 Grocery Lane', city: 'Springfield', state: 'IL', zip: '62705', phone: '555-0013', fax: '555-0014', hours: '8AM-8PM' },
  { id: '8', name: 'Smith Family Pharmacy', address: '100 Local St', city: 'Springfield', state: 'IL', zip: '62701', phone: '555-0015', fax: '555-0016', hours: '9AM-6PM' },
  { id: '9', name: 'Express Scripts Mail Order', address: 'PO Box 1234', city: 'St. Louis', state: 'MO', zip: '63101', phone: '800-555-0001', hours: 'Mail Order' },
  { id: '10', name: 'CVS Pharmacy - Downtown', address: '50 Central Ave', city: 'Springfield', state: 'IL', zip: '62701', phone: '555-0017', fax: '555-0018', hours: '7AM-11PM' },
];

interface PharmacySearchProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (pharmacy: Pharmacy) => void;
  selectedPharmacy?: Pharmacy | null;
  preferredPharmacyIds?: string[];
}

export function PharmacySearch({ 
  open, 
  onOpenChange, 
  onSelect, 
  selectedPharmacy,
  preferredPharmacyIds = [] 
}: PharmacySearchProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [pharmacies, setPharmacies] = useState<Pharmacy[]>([]);

  useEffect(() => {
    // Filter pharmacies based on search
    const filtered = PHARMACIES.filter(p => {
      const searchLower = searchQuery.toLowerCase();
      return (
        p.name.toLowerCase().includes(searchLower) ||
        p.address.toLowerCase().includes(searchLower) ||
        p.city.toLowerCase().includes(searchLower) ||
        p.zip.includes(searchQuery)
      );
    }).map(p => ({
      ...p,
      isPreferred: preferredPharmacyIds.includes(p.id),
    }));

    // Sort: preferred first, then 24-hour, then alphabetically
    filtered.sort((a, b) => {
      if (a.isPreferred && !b.isPreferred) return -1;
      if (!a.isPreferred && b.isPreferred) return 1;
      if (a.is24Hour && !b.is24Hour) return -1;
      if (!a.is24Hour && b.is24Hour) return 1;
      return a.name.localeCompare(b.name);
    });

    setPharmacies(filtered);
  }, [searchQuery, preferredPharmacyIds]);

  const handleSelect = (pharmacy: Pharmacy) => {
    onSelect(pharmacy);
    onOpenChange(false);
    setSearchQuery('');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Select Pharmacy</DialogTitle>
          <DialogDescription>
            Search by name, address, or ZIP code
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search pharmacies..."
              className="pl-10"
              autoFocus
            />
          </div>

          <ScrollArea className="h-[400px] pr-4">
            <div className="space-y-2">
              {pharmacies.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  No pharmacies found matching your search
                </div>
              ) : (
                pharmacies.map((pharmacy) => (
                  <button
                    key={pharmacy.id}
                    onClick={() => handleSelect(pharmacy)}
                    className={`w-full text-left p-4 rounded-xl border transition-all hover:border-primary/50 hover:bg-accent/50 ${
                      selectedPharmacy?.id === pharmacy.id 
                        ? 'border-primary bg-primary/5' 
                        : 'border-border'
                    }`}
                  >
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-foreground">{pharmacy.name}</span>
                          {pharmacy.isPreferred && (
                            <Badge variant="secondary" className="text-xs">
                              <Star className="w-3 h-3 mr-1 fill-current" />
                              Preferred
                            </Badge>
                          )}
                          {pharmacy.is24Hour && (
                            <Badge variant="outline" className="text-xs">24hr</Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-1 text-sm text-muted-foreground mt-1">
                          <MapPin className="w-3 h-3" />
                          {pharmacy.address}, {pharmacy.city}, {pharmacy.state} {pharmacy.zip}
                        </div>
                        <div className="flex items-center gap-4 mt-2 text-sm text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <Phone className="w-3 h-3" />
                            {pharmacy.phone}
                          </span>
                          {pharmacy.hours && (
                            <span className="flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {pharmacy.hours}
                            </span>
                          )}
                        </div>
                      </div>
                      {selectedPharmacy?.id === pharmacy.id && (
                        <Check className="w-5 h-5 text-primary flex-shrink-0" />
                      )}
                    </div>
                  </button>
                ))
              )}
            </div>
          </ScrollArea>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Helper component for displaying selected pharmacy inline
export function PharmacyDisplay({ pharmacy }: { pharmacy: Pharmacy }) {
  return (
    <div className="p-3 bg-muted/50 rounded-lg">
      <div className="font-medium text-foreground">{pharmacy.name}</div>
      <div className="text-sm text-muted-foreground">
        {pharmacy.address}, {pharmacy.city}, {pharmacy.state} {pharmacy.zip}
      </div>
      <div className="text-sm text-muted-foreground mt-1">
        <Phone className="w-3 h-3 inline mr-1" />
        {pharmacy.phone}
        {pharmacy.fax && (
          <span className="ml-3">Fax: {pharmacy.fax}</span>
        )}
      </div>
    </div>
  );
}
