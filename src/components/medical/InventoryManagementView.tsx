import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Package, Plus, Search, AlertTriangle, Calendar, Trash2, ArrowDown, ArrowUp } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { format, differenceInDays } from "date-fns";

interface InventoryItem {
  id: string;
  item_name: string;
  category: string;
  sku: string | null;
  current_quantity: number;
  reorder_level: number;
  unit: string;
  lot_number: string | null;
  expiration_date: string | null;
  supplier: string | null;
  cost_per_unit: number | null;
  location: string | null;
  notes: string | null;
}

const CATEGORIES = ["vaccine", "supply", "equipment", "medication"];

export function InventoryManagementView() {
  const { user } = useAuth();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [usageDialogOpen, setUsageDialogOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null);
  const [usageQty, setUsageQty] = useState("1");
  const [usageNotes, setUsageNotes] = useState("");
  const [newItem, setNewItem] = useState({
    item_name: "", category: "supply", sku: "", current_quantity: "0",
    reorder_level: "10", unit: "each", lot_number: "", expiration_date: "",
    supplier: "", cost_per_unit: "", location: "", notes: "",
  });

  const fetchItems = async () => {
    if (!user) return;
    const { data } = await supabase
      .from("inventory_items")
      .select("*")
      .eq("physician_id", user.id)
      .order("item_name");
    if (data) setItems(data);
  };

  useEffect(() => { fetchItems(); }, [user]);

  const filteredItems = items.filter(item => {
    const matchesSearch = item.item_name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = categoryFilter === "all" || item.category === categoryFilter;
    return matchesSearch && matchesCategory;
  });

  const lowStockItems = items.filter(i => i.current_quantity <= i.reorder_level);
  const expiringItems = items.filter(i => i.expiration_date && differenceInDays(new Date(i.expiration_date), new Date()) <= 30 && differenceInDays(new Date(i.expiration_date), new Date()) >= 0);
  const totalValue = items.reduce((s, i) => s + (i.current_quantity * (i.cost_per_unit || 0)), 0);

  const handleAddItem = async () => {
    if (!user || !newItem.item_name) return;
    const { error } = await supabase.from("inventory_items").insert({
      physician_id: user.id,
      item_name: newItem.item_name,
      category: newItem.category,
      sku: newItem.sku || null,
      current_quantity: parseInt(newItem.current_quantity) || 0,
      reorder_level: parseInt(newItem.reorder_level) || 10,
      unit: newItem.unit,
      lot_number: newItem.lot_number || null,
      expiration_date: newItem.expiration_date || null,
      supplier: newItem.supplier || null,
      cost_per_unit: newItem.cost_per_unit ? parseFloat(newItem.cost_per_unit) : null,
      location: newItem.location || null,
      notes: newItem.notes || null,
    });
    if (error) { toast.error("Failed to add item"); } else {
      toast.success("Item added");
      setAddDialogOpen(false);
      setNewItem({ item_name: "", category: "supply", sku: "", current_quantity: "0", reorder_level: "10", unit: "each", lot_number: "", expiration_date: "", supplier: "", cost_per_unit: "", location: "", notes: "" });
      fetchItems();
    }
  };

  const handleRecordUsage = async () => {
    if (!user || !selectedItem) return;
    const qty = parseInt(usageQty) || 0;
    if (qty <= 0) return;

    // Insert transaction. Checked before the count moves: the inverse of the
    // case below — a lost usage row with a successful count update — is stock
    // that drops with no record of why.
    const { error: usageError } = await supabase.from("inventory_transactions").insert({
      physician_id: user.id,
      item_id: selectedItem.id,
      transaction_type: "usage",
      quantity: qty,
      notes: usageNotes || null,
    });
    if (usageError) {
      toast.error(`Could not record usage: ${usageError.message}`);
      return;
    }

    // Update quantity. The usage row above is already written, so a failure
    // here leaves stock counted higher than it is — which is how a clinic runs
    // out of something the screen says it has.
    const newQty = Math.max(0, selectedItem.current_quantity - qty);
    const { error } = await supabase.from("inventory_items").update({ current_quantity: newQty }).eq("id", selectedItem.id);
    if (error) {
      toast.error(`Usage recorded, but the stock count did not update: ${error.message}`);
      setUsageDialogOpen(false);
      fetchItems();
      return;
    }

    toast.success(`Recorded usage of ${qty} ${selectedItem.unit}`);
    setUsageDialogOpen(false);
    setUsageQty("1");
    setUsageNotes("");
    fetchItems();
  };

  const handleDeleteItem = async (id: string) => {
    const { error } = await supabase.from("inventory_items").delete().eq("id", id);
    if (error) { toast.error(`Could not delete this item: ${error.message}`); return; }
    toast.success("Item deleted");
    fetchItems();
  };

  return (
    <ScrollArea className="flex-1">
      <div className="p-4 md:p-6 space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
              <Package className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-foreground">Inventory Management</h1>
              <p className="text-sm text-muted-foreground">Track supplies, vaccines & equipment</p>
            </div>
          </div>
          <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
            <DialogTrigger asChild>
              <Button><Plus className="w-4 h-4 mr-2" />Add Item</Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader><DialogTitle>Add Inventory Item</DialogTitle></DialogHeader>
              <div className="grid grid-cols-2 gap-4 max-h-[60vh] overflow-y-auto">
                <div className="col-span-2"><Label>Item Name *</Label><Input value={newItem.item_name} onChange={e => setNewItem(p => ({ ...p, item_name: e.target.value }))} /></div>
                <div><Label>Category</Label>
                  <Select value={newItem.category} onValueChange={v => setNewItem(p => ({ ...p, category: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div><Label>SKU</Label><Input value={newItem.sku} onChange={e => setNewItem(p => ({ ...p, sku: e.target.value }))} /></div>
                <div><Label>Quantity</Label><Input type="number" value={newItem.current_quantity} onChange={e => setNewItem(p => ({ ...p, current_quantity: e.target.value }))} /></div>
                <div><Label>Reorder Level</Label><Input type="number" value={newItem.reorder_level} onChange={e => setNewItem(p => ({ ...p, reorder_level: e.target.value }))} /></div>
                <div><Label>Unit</Label><Input value={newItem.unit} onChange={e => setNewItem(p => ({ ...p, unit: e.target.value }))} /></div>
                <div><Label>Lot Number</Label><Input value={newItem.lot_number} onChange={e => setNewItem(p => ({ ...p, lot_number: e.target.value }))} /></div>
                <div><Label>Expiration Date</Label><Input type="date" value={newItem.expiration_date} onChange={e => setNewItem(p => ({ ...p, expiration_date: e.target.value }))} /></div>
                <div><Label>Cost per Unit ($)</Label><Input type="number" step="0.01" value={newItem.cost_per_unit} onChange={e => setNewItem(p => ({ ...p, cost_per_unit: e.target.value }))} /></div>
                <div><Label>Supplier</Label><Input value={newItem.supplier} onChange={e => setNewItem(p => ({ ...p, supplier: e.target.value }))} /></div>
                <div><Label>Location</Label><Input value={newItem.location} onChange={e => setNewItem(p => ({ ...p, location: e.target.value }))} /></div>
                <div className="col-span-2"><Label>Notes</Label><Textarea value={newItem.notes} onChange={e => setNewItem(p => ({ ...p, notes: e.target.value }))} /></div>
                <div className="col-span-2"><Button onClick={handleAddItem} className="w-full">Add Item</Button></div>
              </div>
            </DialogContent>
          </Dialog>
        </div>

        {/* Alert Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className={lowStockItems.length > 0 ? "border-destructive/50" : ""}>
            <CardContent className="p-4 flex items-center gap-4">
              <AlertTriangle className={`w-8 h-8 ${lowStockItems.length > 0 ? "text-destructive" : "text-muted-foreground"}`} />
              <div>
                <p className="text-2xl font-bold text-foreground">{lowStockItems.length}</p>
                <p className="text-sm text-muted-foreground">Low Stock Items</p>
              </div>
            </CardContent>
          </Card>
          <Card className={expiringItems.length > 0 ? "border-warning/50" : ""}>
            <CardContent className="p-4 flex items-center gap-4">
              <Calendar className={`w-8 h-8 ${expiringItems.length > 0 ? "text-warning" : "text-muted-foreground"}`} />
              <div>
                <p className="text-2xl font-bold text-foreground">{expiringItems.length}</p>
                <p className="text-sm text-muted-foreground">Expiring Soon (30d)</p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 flex items-center gap-4">
              <Package className="w-8 h-8 text-primary" />
              <div>
                <p className="text-2xl font-bold text-foreground">${totalValue.toLocaleString()}</p>
                <p className="text-sm text-muted-foreground">Total Value</p>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Search & Filter */}
        <div className="flex gap-4">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input placeholder="Search items..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} className="pl-10" />
          </div>
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Categories</SelectItem>
              {CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {/* Items List */}
        <Card>
          <CardContent className="p-0">
            {filteredItems.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">No inventory items found. Add items to get started.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/50">
                      <th className="text-left p-3 font-medium text-muted-foreground">Item</th>
                      <th className="text-left p-3 font-medium text-muted-foreground">Category</th>
                      <th className="text-left p-3 font-medium text-muted-foreground">Qty</th>
                      <th className="text-left p-3 font-medium text-muted-foreground">Expiry</th>
                      <th className="text-left p-3 font-medium text-muted-foreground">Location</th>
                      <th className="text-left p-3 font-medium text-muted-foreground">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.map(item => {
                      const isLow = item.current_quantity <= item.reorder_level;
                      const isExpiring = item.expiration_date && differenceInDays(new Date(item.expiration_date), new Date()) <= 30;
                      return (
                        <tr key={item.id} className="border-b border-border/50 hover:bg-muted/30">
                          <td className="p-3">
                            <div className="font-medium text-foreground">{item.item_name}</div>
                            {item.lot_number && <span className="text-xs text-muted-foreground">Lot: {item.lot_number}</span>}
                          </td>
                          <td className="p-3"><Badge variant="outline">{item.category}</Badge></td>
                          <td className="p-3">
                            <span className={isLow ? "text-destructive font-bold" : "text-foreground"}>
                              {item.current_quantity} {item.unit}
                            </span>
                            {isLow && <AlertTriangle className="w-3 h-3 inline ml-1 text-destructive" />}
                          </td>
                          <td className="p-3">
                            {item.expiration_date ? (
                              <span className={isExpiring ? "text-warning font-medium" : "text-foreground"}>
                                {format(new Date(item.expiration_date), "MMM d, yyyy")}
                              </span>
                            ) : "—"}
                          </td>
                          <td className="p-3 text-muted-foreground">{item.location || "—"}</td>
                          <td className="p-3">
                            <div className="flex gap-1">
                              <Button variant="ghost" size="sm" onClick={() => { setSelectedItem(item); setUsageDialogOpen(true); }}>
                                <ArrowDown className="w-3 h-3 mr-1" />Use
                              </Button>
                              <Button variant="ghost" size="sm" className="text-destructive" onClick={() => handleDeleteItem(item.id)}>
                                <Trash2 className="w-3 h-3" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Usage Dialog */}
        <Dialog open={usageDialogOpen} onOpenChange={setUsageDialogOpen}>
          <DialogContent>
            <DialogHeader><DialogTitle>Record Usage — {selectedItem?.item_name}</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">Current stock: {selectedItem?.current_quantity} {selectedItem?.unit}</p>
              <div><Label>Quantity Used</Label><Input type="number" min="1" value={usageQty} onChange={e => setUsageQty(e.target.value)} /></div>
              <div><Label>Notes</Label><Textarea value={usageNotes} onChange={e => setUsageNotes(e.target.value)} placeholder="Optional notes..." /></div>
              <Button onClick={handleRecordUsage} className="w-full">Record Usage</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </ScrollArea>
  );
}
