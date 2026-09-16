import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { httpHref } from "@/lib/htmlEscape";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Search, Plus, Loader2, MapPin, Phone, Globe, Mail, Home, Utensils, Bus, Zap, ShieldCheck, Briefcase, GraduationCap } from "lucide-react";

interface ResourceRow {
  id: string;
  name: string;
  category: string;
  description: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip_code: string | null;
  phone: string | null;
  website: string | null;
  email: string | null;
  eligibility_criteria: string | null;
  is_active: boolean;
}

const CATEGORY_ICONS: Record<string, any> = {
  food: Utensils,
  housing: Home,
  transportation: Bus,
  utilities: Zap,
  safety: ShieldCheck,
  employment: Briefcase,
  education: GraduationCap,
};

const CATEGORIES = ["food", "housing", "transportation", "utilities", "safety", "employment", "education"];

export function CommunityResourcesView() {
  const { toast } = useToast();
  const [resources, setResources] = useState<ResourceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<Partial<ResourceRow>>({
    name: "",
    category: "food",
    description: "",
    address: "",
    city: "",
    state: "",
    zip_code: "",
    phone: "",
    website: "",
    email: "",
    eligibility_criteria: "",
    is_active: true,
  });

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    const { data } = await supabase.from("community_resources").select("*").eq("is_active", true).order("name");
    setResources(data || []);
    setLoading(false);
  };

  const handleSave = async () => {
    if (!form.name || !form.category) {
      toast({ title: "Name and category are required", variant: "destructive" });
      return;
    }
    setSaving(true);
    const { error } = await supabase.from("community_resources").insert([form]);
    if (error) {
      toast({ title: "Error saving resource", description: error.message, variant: "destructive" });
    } else {
      toast({ title: "Resource added" });
      setDialogOpen(false);
      setForm({ name: "", category: "food", description: "", address: "", city: "", state: "", zip_code: "", phone: "", website: "", email: "", eligibility_criteria: "", is_active: true });
      fetchData();
    }
    setSaving(false);
  };

  const filtered = resources.filter((r) => {
    const matchesSearch = (r.name + " " + (r.description || "") + " " + (r.city || "")).toLowerCase().includes(search.toLowerCase());
    const matchesCategory = categoryFilter === "all" || r.category === categoryFilter;
    return matchesSearch && matchesCategory;
  });

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="border-b bg-card px-4 py-3 md:px-6 md:py-4 flex flex-col md:flex-row md:items-center gap-3 md:gap-4">
        <div className="flex items-center gap-3 flex-1">
          <MapPin className="w-5 h-5 text-primary" />
          <h1 className="text-lg font-semibold">Community Resources</h1>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative flex-1 md:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input placeholder="Search resources..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
          </div>
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="w-[140px]">
              <SelectValue placeholder="Category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              {CATEGORIES.map((c) => (
                <SelectItem key={c} value={c} className="capitalize">{c}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button size="sm">
                <Plus className="w-4 h-4 mr-2" />
                Add
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg max-h-[90vh] overflow-auto">
              <DialogHeader>
                <DialogTitle>Add Community Resource</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label>Name *</Label>
                  <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
                </div>
                <div className="space-y-1">
                  <Label>Category *</Label>
                  <Select value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CATEGORIES.map((c) => (
                        <SelectItem key={c} value={c} className="capitalize">{c}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Description</Label>
                  <Textarea value={form.description || ""} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Address</Label>
                    <Input value={form.address || ""} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
                  </div>
                  <div className="space-y-1">
                    <Label>City</Label>
                    <Input value={form.city || ""} onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))} />
                  </div>
                  <div className="space-y-1">
                    <Label>State</Label>
                    <Input value={form.state || ""} onChange={(e) => setForm((f) => ({ ...f, state: e.target.value }))} />
                  </div>
                  <div className="space-y-1">
                    <Label>Zip</Label>
                    <Input value={form.zip_code || ""} onChange={(e) => setForm((f) => ({ ...f, zip_code: e.target.value }))} />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Phone</Label>
                  <Input value={form.phone || ""} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
                </div>
                <div className="space-y-1">
                  <Label>Website</Label>
                  <Input value={form.website || ""} onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))} />
                </div>
                <div className="space-y-1">
                  <Label>Email</Label>
                  <Input value={form.email || ""} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
                </div>
                <div className="space-y-1">
                  <Label>Eligibility Criteria</Label>
                  <Textarea value={form.eligibility_criteria || ""} onChange={(e) => setForm((f) => ({ ...f, eligibility_criteria: e.target.value }))} />
                </div>
                <Button onClick={handleSave} disabled={saving} className="w-full">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                  Save Resource
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">No resources found.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((r) => {
              const Icon = CATEGORY_ICONS[r.category] || MapPin;
              return (
                <Card key={r.id}>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="text-base flex items-center gap-2">
                        <Icon className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                        <span className="truncate">{r.name}</span>
                      </CardTitle>
                      <Badge variant="outline" className="capitalize flex-shrink-0">{r.category}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    {r.description && <p className="text-muted-foreground">{r.description}</p>}
                    <div className="space-y-1">
                      {r.address && (
                        <div className="flex items-start gap-2">
                          <MapPin className="w-3.5 h-3.5 text-muted-foreground mt-0.5 flex-shrink-0" />
                          <span>{[r.address, r.city, r.state, r.zip_code].filter(Boolean).join(", ")}</span>
                        </div>
                      )}
                      {r.phone && (
                        <div className="flex items-center gap-2">
                          <Phone className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                          <span>{r.phone}</span>
                        </div>
                      )}
                      {httpHref(r.website) && (
                        <div className="flex items-center gap-2">
                          <Globe className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                          <a href={httpHref(r.website)} target="_blank" rel="noreferrer" className="text-primary hover:underline truncate">{r.website}</a>
                        </div>
                      )}
                      {r.email && (
                        <div className="flex items-center gap-2">
                          <Mail className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                          <span>{r.email}</span>
                        </div>
                      )}
                    </div>
                    {r.eligibility_criteria && (
                      <p className="text-xs text-muted-foreground">Eligibility: {r.eligibility_criteria}</p>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
