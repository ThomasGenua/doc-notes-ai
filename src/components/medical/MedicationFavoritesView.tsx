import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { 
  Plus, 
  Star, 
  Pill, 
  Trash2, 
  Edit2,
  Save,
  X
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';

interface MedicationFavorite {
  id: string;
  medicationName: string;
  defaultDosage: string;
  defaultFrequency: string;
  defaultDuration?: string;
  defaultQuantity?: number;
  defaultRefills: number;
  defaultInstructions?: string;
  warnings: string[];
  useCount: number;
}

interface MedicationFavoritesViewProps {
  onSelectFavorite?: (favorite: MedicationFavorite) => void;
  selectionMode?: boolean;
}

export function MedicationFavoritesView({ onSelectFavorite, selectionMode = false }: MedicationFavoritesViewProps) {
  const { user } = useAuth();
  const [favorites, setFavorites] = useState<MedicationFavorite[]>([]);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingFavorite, setEditingFavorite] = useState<MedicationFavorite | null>(null);
  const [formData, setFormData] = useState({
    medicationName: '',
    defaultDosage: '',
    defaultFrequency: '',
    defaultDuration: '',
    defaultQuantity: '',
    defaultRefills: '0',
    defaultInstructions: '',
    warnings: '',
  });

  useEffect(() => {
    if (user) fetchFavorites();
  }, [user]);

  const fetchFavorites = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('medication_favorites')
      .select('*')
      .eq('physician_id', user.id)
      .order('use_count', { ascending: false });

    if (data) {
      setFavorites(data.map(f => ({
        id: f.id,
        medicationName: f.medication_name,
        defaultDosage: f.default_dosage,
        defaultFrequency: f.default_frequency,
        defaultDuration: f.default_duration || undefined,
        defaultQuantity: f.default_quantity || undefined,
        defaultRefills: f.default_refills || 0,
        defaultInstructions: f.default_instructions || undefined,
        warnings: f.warnings || [],
        useCount: f.use_count || 0,
      })));
    }
  };

  const handleOpenDialog = (favorite?: MedicationFavorite) => {
    if (favorite) {
      setEditingFavorite(favorite);
      setFormData({
        medicationName: favorite.medicationName,
        defaultDosage: favorite.defaultDosage,
        defaultFrequency: favorite.defaultFrequency,
        defaultDuration: favorite.defaultDuration || '',
        defaultQuantity: favorite.defaultQuantity?.toString() || '',
        defaultRefills: favorite.defaultRefills.toString(),
        defaultInstructions: favorite.defaultInstructions || '',
        warnings: favorite.warnings.join(', '),
      });
    } else {
      setEditingFavorite(null);
      setFormData({
        medicationName: '',
        defaultDosage: '',
        defaultFrequency: '',
        defaultDuration: '',
        defaultQuantity: '',
        defaultRefills: '0',
        defaultInstructions: '',
        warnings: '',
      });
    }
    setIsDialogOpen(true);
  };

  const handleSave = async () => {
    if (!user || !formData.medicationName || !formData.defaultDosage || !formData.defaultFrequency) {
      toast.error('Please fill in required fields');
      return;
    }

    const favoriteData = {
      physician_id: user.id,
      medication_name: formData.medicationName,
      default_dosage: formData.defaultDosage,
      default_frequency: formData.defaultFrequency,
      default_duration: formData.defaultDuration || null,
      default_quantity: formData.defaultQuantity ? parseInt(formData.defaultQuantity) : null,
      default_refills: parseInt(formData.defaultRefills) || 0,
      default_instructions: formData.defaultInstructions || null,
      warnings: formData.warnings.split(',').map(w => w.trim()).filter(Boolean),
    };

    // These carry a dose, a quantity and warnings that get copied straight into
    // a prescription. A save that silently did nothing left the prescriber
    // believing a corrected default had been stored.
    if (editingFavorite) {
      const { error } = await supabase.from('medication_favorites').update(favoriteData).eq('id', editingFavorite.id);
      if (error) { toast.error(`Could not update this favourite: ${error.message}`); return; }
      toast.success('Favorite updated');
    } else {
      const { error } = await supabase.from('medication_favorites').insert(favoriteData);
      if (error) { toast.error(`Could not add this favourite: ${error.message}`); return; }
      toast.success('Favorite added');
    }

    setIsDialogOpen(false);
    fetchFavorites();
  };

  const handleDelete = async (id: string) => {
    const { error } = await supabase.from('medication_favorites').delete().eq('id', id);
    if (error) { toast.error(`Could not remove this favourite: ${error.message}`); return; }
    toast.success('Favorite removed');
    fetchFavorites();
  };

  const handleSelect = async (favorite: MedicationFavorite) => {
    if (onSelectFavorite) {
      // fire-and-forget: a use counter for sorting; the selection itself does not depend on it.
      await supabase
        .from('medication_favorites')
        .update({ use_count: favorite.useCount + 1 })
        .eq('id', favorite.id);
      onSelectFavorite(favorite);
    }
  };

  return (
    <div className="flex-1 overflow-auto p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Medication Favorites</h1>
          <p className="text-muted-foreground">Quick-access templates for common prescriptions</p>
        </div>
        <Button onClick={() => handleOpenDialog()}>
          <Plus className="w-4 h-4 mr-2" />
          Add Favorite
        </Button>
      </div>

      {favorites.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center">
            <Star className="w-12 h-12 mx-auto text-muted-foreground/50 mb-4" />
            <h3 className="text-lg font-medium text-foreground mb-1">No favorites yet</h3>
            <p className="text-muted-foreground mb-4">
              Save frequently prescribed medications for quick access
            </p>
            <Button onClick={() => handleOpenDialog()}>
              <Plus className="w-4 h-4 mr-2" />
              Add Your First Favorite
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {favorites.map((favorite) => (
            <Card 
              key={favorite.id} 
              className={selectionMode ? "cursor-pointer hover:border-primary/50 transition-colors" : ""}
              onClick={() => selectionMode && handleSelect(favorite)}
            >
              <CardContent className="p-4">
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                      <Pill className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <h3 className="font-medium text-foreground">{favorite.medicationName}</h3>
                      <p className="text-sm text-muted-foreground">{favorite.defaultDosage}</p>
                    </div>
                  </div>
                  {!selectionMode && (
                    <div className="flex gap-1">
                      <Button variant="ghost" size="icon" onClick={() => handleOpenDialog(favorite)}>
                        <Edit2 className="w-4 h-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => handleDelete(favorite.id)}>
                        <Trash2 className="w-4 h-4 text-destructive" />
                      </Button>
                    </div>
                  )}
                </div>
                <div className="space-y-1 text-sm text-muted-foreground">
                  <p>{favorite.defaultFrequency}</p>
                  {favorite.defaultDuration && <p>Duration: {favorite.defaultDuration}</p>}
                  {favorite.defaultQuantity && <p>Qty: {favorite.defaultQuantity}</p>}
                  <p>Refills: {favorite.defaultRefills}</p>
                </div>
                <div className="flex items-center gap-2 mt-3 pt-3 border-t border-border">
                  <Star className="w-3 h-3 text-warning" />
                  <span className="text-xs text-muted-foreground">Used {favorite.useCount} times</span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingFavorite ? 'Edit Favorite' : 'Add Favorite Medication'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Medication Name *</Label>
              <Input value={formData.medicationName} onChange={(e) => setFormData({ ...formData, medicationName: e.target.value })} placeholder="e.g., Metformin" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Dosage *</Label>
                <Input value={formData.defaultDosage} onChange={(e) => setFormData({ ...formData, defaultDosage: e.target.value })} placeholder="e.g., 500mg" />
              </div>
              <div className="space-y-2">
                <Label>Frequency *</Label>
                <Input value={formData.defaultFrequency} onChange={(e) => setFormData({ ...formData, defaultFrequency: e.target.value })} placeholder="e.g., Twice daily" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label>Duration</Label>
                <Input value={formData.defaultDuration} onChange={(e) => setFormData({ ...formData, defaultDuration: e.target.value })} placeholder="30 days" />
              </div>
              <div className="space-y-2">
                <Label>Quantity</Label>
                <Input type="number" value={formData.defaultQuantity} onChange={(e) => setFormData({ ...formData, defaultQuantity: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>Refills</Label>
                <Input type="number" value={formData.defaultRefills} onChange={(e) => setFormData({ ...formData, defaultRefills: e.target.value })} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Instructions</Label>
              <Textarea value={formData.defaultInstructions} onChange={(e) => setFormData({ ...formData, defaultInstructions: e.target.value })} placeholder="Take with food..." />
            </div>
            <div className="space-y-2">
              <Label>Warnings (comma-separated)</Label>
              <Input value={formData.warnings} onChange={(e) => setFormData({ ...formData, warnings: e.target.value })} placeholder="Monitor renal function, Avoid alcohol" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave}>
              <Save className="w-4 h-4 mr-2" />
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
