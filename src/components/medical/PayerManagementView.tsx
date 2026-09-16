import { useState, useEffect } from 'react';
import { Plus, Edit, Trash2, Building2, Phone, Mail, Globe, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { httpHref } from '@/lib/htmlEscape';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

interface Payer {
  id: string;
  name: string;
  payerId?: string;
  electronicPayerId?: string;
  address?: string;
  phone?: string;
  fax?: string;
  email?: string;
  website?: string;
  isActive: boolean;
  notes?: string;
}

export function PayerManagementView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [payers, setPayers] = useState<Payer[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingPayer, setEditingPayer] = useState<Payer | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    payerId: '',
    electronicPayerId: '',
    address: '',
    phone: '',
    fax: '',
    email: '',
    website: '',
    isActive: true,
    notes: '',
  });

  useEffect(() => {
    fetchPayers();
  }, [user]);

  const fetchPayers = async () => {
    if (!user) return;
    setLoading(true);

    const { data, error } = await supabase
      .from('payers')
      .select('*')
      .eq('physician_id', user.id)
      .order('name');

    if (error) {
      toast({ title: 'Error', description: 'Failed to load payers', variant: 'destructive' });
    } else {
      setPayers((data || []).map(p => ({
        id: p.id,
        name: p.name,
        payerId: p.payer_id || undefined,
        electronicPayerId: p.electronic_payer_id || undefined,
        address: p.address || undefined,
        phone: p.phone || undefined,
        fax: p.fax || undefined,
        email: p.email || undefined,
        website: p.website || undefined,
        isActive: p.is_active,
        notes: p.notes || undefined,
      })));
    }
    setLoading(false);
  };

  const openNewDialog = () => {
    setEditingPayer(null);
    setFormData({
      name: '',
      payerId: '',
      electronicPayerId: '',
      address: '',
      phone: '',
      fax: '',
      email: '',
      website: '',
      isActive: true,
      notes: '',
    });
    setDialogOpen(true);
  };

  const openEditDialog = (payer: Payer) => {
    setEditingPayer(payer);
    setFormData({
      name: payer.name,
      payerId: payer.payerId || '',
      electronicPayerId: payer.electronicPayerId || '',
      address: payer.address || '',
      phone: payer.phone || '',
      fax: payer.fax || '',
      email: payer.email || '',
      website: payer.website || '',
      isActive: payer.isActive,
      notes: payer.notes || '',
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!user || !formData.name) {
      toast({ title: 'Missing Information', description: 'Payer name is required', variant: 'destructive' });
      return;
    }

    const payerData = {
      physician_id: user.id,
      name: formData.name,
      payer_id: formData.payerId || null,
      electronic_payer_id: formData.electronicPayerId || null,
      address: formData.address || null,
      phone: formData.phone || null,
      fax: formData.fax || null,
      email: formData.email || null,
      website: formData.website || null,
      is_active: formData.isActive,
      notes: formData.notes || null,
    };

    if (editingPayer) {
      const { error } = await supabase
        .from('payers')
        .update(payerData)
        .eq('id', editingPayer.id);

      if (error) {
        toast({ title: 'Error', description: 'Failed to update payer', variant: 'destructive' });
        return;
      }
      toast({ title: 'Payer Updated', description: 'Payer information has been saved' });
    } else {
      const { error } = await supabase
        .from('payers')
        .insert(payerData);

      if (error) {
        toast({ title: 'Error', description: 'Failed to add payer', variant: 'destructive' });
        return;
      }
      toast({ title: 'Payer Added', description: 'New payer has been added to your directory' });
    }

    setDialogOpen(false);
    fetchPayers();
  };

  const handleDelete = async (id: string) => {
    const { error } = await supabase
      .from('payers')
      .delete()
      .eq('id', id);

    if (error) {
      toast({ title: 'Error', description: 'Failed to delete payer. It may have associated fee schedules.', variant: 'destructive' });
      return;
    }

    toast({ title: 'Payer Deleted', description: 'Payer has been removed' });
    fetchPayers();
  };

  const filteredPayers = payers.filter(p =>
    p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    p.payerId?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <div className="flex items-center justify-between p-6 border-b border-border">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Payer Directory</h1>
          <p className="text-sm text-muted-foreground">Manage insurance payers for billing</p>
        </div>
        <Button onClick={openNewDialog}>
          <Plus className="w-4 h-4 mr-2" />
          Add Payer
        </Button>
      </div>

      <div className="p-6 border-b border-border">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search payers..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center h-48">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
          </div>
        ) : filteredPayers.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-center">
            <Building2 className="w-12 h-12 text-muted-foreground mb-4" />
            <h3 className="font-medium text-muted-foreground">No Payers Found</h3>
            <p className="text-sm text-muted-foreground mt-1">Add insurance payers to your directory</p>
            <Button onClick={openNewDialog} className="mt-4">
              <Plus className="w-4 h-4 mr-2" />
              Add First Payer
            </Button>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredPayers.map((payer) => (
              <Card key={payer.id} className={!payer.isActive ? 'opacity-60' : ''}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                        <Building2 className="w-5 h-5 text-primary" />
                      </div>
                      <div>
                        <CardTitle className="text-base">{payer.name}</CardTitle>
                        {payer.payerId && (
                          <p className="text-xs text-muted-foreground">ID: {payer.payerId}</p>
                        )}
                      </div>
                    </div>
                    <Badge variant={payer.isActive ? 'default' : 'secondary'}>
                      {payer.isActive ? 'Active' : 'Inactive'}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2 text-sm">
                    {payer.phone && (
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <Phone className="w-3 h-3" />
                        {payer.phone}
                      </div>
                    )}
                    {payer.email && (
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <Mail className="w-3 h-3" />
                        {payer.email}
                      </div>
                    )}
                    {httpHref(payer.website) && (
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <Globe className="w-3 h-3" />
                        <a href={httpHref(payer.website)} target="_blank" rel="noopener noreferrer" className="hover:underline">
                          {payer.website.replace(/^https?:\/\//, '')}
                        </a>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 mt-4 pt-4 border-t">
                    <Button variant="outline" size="sm" className="flex-1" onClick={() => openEditDialog(payer)}>
                      <Edit className="w-3 h-3 mr-1" />
                      Edit
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => handleDelete(payer.id)} className="text-destructive hover:text-destructive">
                      <Trash2 className="w-3 h-3" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Add/Edit Payer Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingPayer ? 'Edit Payer' : 'Add Payer'}
            </DialogTitle>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="name">Payer Name *</Label>
              <Input
                id="name"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="Blue Cross Blue Shield"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="payerId">Payer ID</Label>
                <Input
                  id="payerId"
                  value={formData.payerId}
                  onChange={(e) => setFormData({ ...formData, payerId: e.target.value })}
                  placeholder="BCBS001"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="electronicPayerId">Electronic Payer ID</Label>
                <Input
                  id="electronicPayerId"
                  value={formData.electronicPayerId}
                  onChange={(e) => setFormData({ ...formData, electronicPayerId: e.target.value })}
                  placeholder="For clearinghouse"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="address">Address</Label>
              <Textarea
                id="address"
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                placeholder="123 Insurance Way, Suite 100..."
                rows={2}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="phone">Phone</Label>
                <Input
                  id="phone"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  placeholder="(800) 555-1234"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="fax">Fax</Label>
                <Input
                  id="fax"
                  value={formData.fax}
                  onChange={(e) => setFormData({ ...formData, fax: e.target.value })}
                  placeholder="(800) 555-1235"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  placeholder="claims@insurance.com"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="website">Website</Label>
                <Input
                  id="website"
                  value={formData.website}
                  onChange={(e) => setFormData({ ...formData, website: e.target.value })}
                  placeholder="https://www.insurance.com"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                placeholder="Additional notes..."
                rows={2}
              />
            </div>

            <div className="flex items-center justify-between">
              <Label htmlFor="isActive">Active Payer</Label>
              <Switch
                id="isActive"
                checked={formData.isActive}
                onCheckedChange={(checked) => setFormData({ ...formData, isActive: checked })}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave}>
              {editingPayer ? 'Update' : 'Add'} Payer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
