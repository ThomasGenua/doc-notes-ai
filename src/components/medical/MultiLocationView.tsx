import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import { currentPracticeId } from "@/lib/practice";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { Building2, Plus, MapPin, Phone } from "lucide-react";
import { TableSkeleton } from "@/components/TableSkeleton";

export function MultiLocationView() {
  const { user } = useAuth();
  const [locations, setLocations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showDialog, setShowDialog] = useState(false);
  const [form, setForm] = useState({
    name: "", address: "", city: "", state: "", zip_code: "", phone: "", fax: "", is_primary: false, notes: "",
  });

  useEffect(() => { if (user) fetchLocations(); }, [user]);

  const fetchLocations = async () => {
    if (!user) return;
    setLoading(true);
    // Through practice_members. This used to filter `practices.owner_id`,
    // which does not exist — the read 500'd and the locations list was empty
    // for everyone, which looks identical to a practice with no locations.
    const practiceId = await currentPracticeId(user.id);
    if (practiceId) {
      const locRes = await (supabase as any).from("practice_locations").select("*").eq("practice_id", practiceId);
      setLocations((locRes.data || []) as any[]);
    }
    setLoading(false);
  };

  const handleAdd = async () => {
    if (!user || !form.name) return;
    const practiceId = await currentPracticeId(user.id);
    if (!practiceId) { toast.error("No practice found"); return; }

    const insertData: any = {
      practice_id: practiceId,
      name: form.name,
      address: form.address || null,
      phone: form.phone || null,
      fax: form.fax || null,
      is_primary: form.is_primary,
    };
    const { error }: any = await (supabase as any).from("practice_locations").insert(insertData);
    if (error) { toast.error("Failed to add location"); return; }
    toast.success("Location added");
    setShowDialog(false);
    setForm({ name: "", address: "", city: "", state: "", zip_code: "", phone: "", fax: "", is_primary: false, notes: "" });
    fetchLocations();
  };

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
            <Building2 className="w-5 h-5 md:w-6 md:h-6 text-primary flex-shrink-0" /> Practice Locations
          </h1>
          <p className="text-sm text-muted-foreground">Manage multiple practice locations</p>
        </div>
        <Dialog open={showDialog} onOpenChange={setShowDialog}>
          <DialogTrigger asChild><Button className="w-full sm:w-auto"><Plus className="w-4 h-4 mr-2" /> Add Location</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Add Location</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div><Label>Location Name</Label><Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></div>
              <div><Label>Address</Label><Textarea value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} /></div>
              <div className="grid grid-cols-2 gap-2">
                <div><Label>Phone</Label><Input value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} /></div>
                <div><Label>Fax</Label><Input value={form.fax} onChange={e => setForm(f => ({ ...f, fax: e.target.value }))} /></div>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={form.is_primary} onCheckedChange={v => setForm(f => ({ ...f, is_primary: v }))} />
                <Label>Primary Location</Label>
              </div>
              <Button onClick={handleAdd} className="w-full">Save</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {loading ? <TableSkeleton rows={4} /> : locations.length === 0 ? (
        <Card><CardContent className="pt-6"><p className="text-muted-foreground">No locations configured. Add your first practice location.</p></CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {locations.map(loc => (
            <Card key={loc.id}>
              <CardHeader>
                <CardTitle className="flex items-center justify-between">
                  <span className="flex items-center gap-2"><MapPin className="w-4 h-4" /> {loc.name}</span>
                  {loc.is_primary && <Badge>Primary</Badge>}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {loc.address && <p className="text-muted-foreground">{loc.address}</p>}
                {loc.phone && <p className="flex items-center gap-2"><Phone className="w-3 h-3" /> {loc.phone}</p>}
                {loc.fax && <p className="text-muted-foreground">Fax: {loc.fax}</p>}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
