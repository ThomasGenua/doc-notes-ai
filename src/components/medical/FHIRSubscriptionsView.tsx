import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Webhook, Plus, Play, Trash2, CheckCircle2, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";

interface Subscription {
  id: string;
  name: string;
  resource_type: string;
  criteria: string | null;
  endpoint_url: string;
  status: string;
  fire_count: number;
  last_fired_at: string | null;
}

interface Delivery {
  id: string;
  subscription_id: string;
  resource_type: string;
  resource_id: string | null;
  status: string;
  http_status: number | null;
  error_message: string | null;
  payload_summary: string | null;
  delivered_at: string;
}

const RESOURCE_TYPES = [
  "Patient", "Observation", "MedicationRequest", "Condition",
  "AllergyIntolerance", "Immunization", "Encounter", "DiagnosticReport",
];

export function FHIRSubscriptionsView() {
  const { user } = useAuth();
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [open, setOpen] = useState(false);
  const [firing, setFiring] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", resource_type: "Observation", criteria: "", endpoint_url: "" });

  useEffect(() => { if (user) { loadSubs(); loadDeliveries(); } }, [user]);

  const loadSubs = async () => {
    const { data } = await supabase.from("fhir_subscriptions").select("*").order("created_at", { ascending: false });
    if (data) setSubs(data as Subscription[]);
  };
  const loadDeliveries = async () => {
    const { data } = await supabase.from("fhir_subscription_deliveries").select("*").order("delivered_at", { ascending: false }).limit(50);
    if (data) setDeliveries(data as Delivery[]);
  };

  const create = async () => {
    if (!user || !form.name || !form.endpoint_url) { toast.error("Name and endpoint required"); return; }
    try { new URL(form.endpoint_url); } catch { toast.error("Invalid endpoint URL"); return; }
    const { error } = await supabase.from("fhir_subscriptions").insert({
      physician_id: user.id,
      name: form.name,
      resource_type: form.resource_type,
      criteria: form.criteria || null,
      endpoint_url: form.endpoint_url,
      secret_token: crypto.randomUUID(),
    });
    if (error) { toast.error(error.message); return; }
    toast.success("Subscription created");
    setOpen(false);
    setForm({ name: "", resource_type: "Observation", criteria: "", endpoint_url: "" });
    loadSubs();
  };

  const remove = async (id: string) => {
    // A subscription is an outbound feed of clinical data. Reporting it removed
    // while it still exists means data keeps leaving after someone believes
    // they stopped it.
    const { error } = await supabase.from("fhir_subscriptions").delete().eq("id", id);
    if (error) { toast.error(`Could not remove the subscription: ${error.message}`); return; }
    toast.success("Subscription removed");
    loadSubs();
  };

  const toggleStatus = async (s: Subscription) => {
    const next = s.status === "active" ? "paused" : "active";
    const { error } = await supabase.from("fhir_subscriptions").update({ status: next }).eq("id", s.id);
    if (error) { toast.error(`Could not ${next === "paused" ? "pause" : "resume"} the subscription: ${error.message}`); return; }
    loadSubs();
  };

  // Simulated webhook delivery — POSTs the FHIR notification envelope client-side.
  // Records the delivery outcome whether the endpoint is reachable or not.
  const testFire = async (s: Subscription) => {
    if (!user) return;
    setFiring(s.id);
    const fakeResourceId = `test-${Date.now()}`;
    const payload = {
      resourceType: "Bundle",
      type: "history",
      timestamp: new Date().toISOString(),
      entry: [{
        resource: {
          resourceType: "SubscriptionStatus",
          status: "active",
          type: "event-notification",
          notificationEvent: [{ eventNumber: s.fire_count + 1, focus: { reference: `${s.resource_type}/${fakeResourceId}` } }],
        },
      }],
    };
    let httpStatus: number | null = null;
    let status = "delivered";
    let errorMessage: string | null = null;
    try {
      const res = await fetch(s.endpoint_url, {
        method: "POST",
        mode: "cors",
        headers: { "Content-Type": "application/fhir+json", "X-Subscription-Id": s.id },
        body: JSON.stringify(payload),
      });
      httpStatus = res.status;
      if (!res.ok) status = "failed";
    } catch (e: any) {
      status = "failed";
      errorMessage = e?.message || "Network error (CORS or unreachable)";
    }
    const { error: deliveryError } = await supabase.from("fhir_subscription_deliveries").insert({
      subscription_id: s.id,
      physician_id: user.id,
      resource_type: s.resource_type,
      resource_id: fakeResourceId,
      status, http_status: httpStatus, error_message: errorMessage,
      payload_summary: `event ${s.fire_count + 1} → ${s.resource_type}/${fakeResourceId}`,
    });
    if (deliveryError) {
      toast.error("Could not record this delivery", { description: deliveryError.message });
      setFiring(null);
      return;
    }
    const { error: fireError } = await supabase.from("fhir_subscriptions")
      .update({ fire_count: s.fire_count + 1, last_fired_at: new Date().toISOString() })
      .eq("id", s.id);
    if (fireError) {
      toast.error("Delivery recorded, but the fire count did not save", { description: fireError.message });
    } else {
      toast[status === "delivered" ? "success" : "error"](
        status === "delivered" ? "Notification delivered" : `Delivery failed: ${errorMessage || httpStatus}`
      );
    }
    setFiring(null);
    loadSubs();
    loadDeliveries();
  };

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
            <Webhook className="w-5 h-5 md:w-6 md:h-6 text-primary flex-shrink-0" /> FHIR Subscriptions
          </h1>
          <p className="text-muted-foreground">Register webhook endpoints for FHIR resource change notifications</p>
        </div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild><Button><Plus className="w-4 h-4 mr-2" />New Subscription</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Create FHIR Subscription</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div><Label>Name</Label><Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Lab results to partner LIS" /></div>
              <div><Label>Resource Type</Label>
                <Select value={form.resource_type} onValueChange={v => setForm({ ...form, resource_type: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{RESOURCE_TYPES.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Criteria (FHIR search)</Label><Input value={form.criteria} onChange={e => setForm({ ...form, criteria: e.target.value })} placeholder="category=laboratory&status=final" /></div>
              <div><Label>Endpoint URL</Label><Input value={form.endpoint_url} onChange={e => setForm({ ...form, endpoint_url: e.target.value })} placeholder="https://partner.example.com/fhir/webhook" /></div>
            </div>
            <DialogFooter><Button onClick={create}>Create</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <Card>
        <CardHeader><CardTitle>Active Subscriptions ({subs.length})</CardTitle></CardHeader>
        <CardContent>
          {subs.length === 0 ? <p className="text-muted-foreground text-sm">No subscriptions yet.</p> : (
            <Table>
              <TableHeader><TableRow>
                <TableHead>Name</TableHead><TableHead>Resource</TableHead><TableHead>Criteria</TableHead>
                <TableHead>Status</TableHead><TableHead>Fires</TableHead><TableHead>Actions</TableHead>
              </TableRow></TableHeader>
              <TableBody>{subs.map(s => (
                <TableRow key={s.id}>
                  <TableCell>
                    <div className="font-medium">{s.name}</div>
                    <div className="text-xs text-muted-foreground truncate max-w-[240px]">{s.endpoint_url}</div>
                  </TableCell>
                  <TableCell><Badge variant="outline">{s.resource_type}</Badge></TableCell>
                  <TableCell className="text-xs font-mono">{s.criteria || "—"}</TableCell>
                  <TableCell>
                    <Badge variant={s.status === "active" ? "default" : "secondary"} className="cursor-pointer" onClick={() => toggleStatus(s)}>
                      {s.status}
                    </Badge>
                  </TableCell>
                  <TableCell>{s.fire_count}</TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" disabled={firing === s.id} onClick={() => testFire(s)}>
                        <Play className="w-3 h-3 mr-1" />Test
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => remove(s.id)}><Trash2 className="w-3 h-3" /></Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Recent Deliveries</CardTitle></CardHeader>
        <CardContent>
          {deliveries.length === 0 ? <p className="text-muted-foreground text-sm">No deliveries yet.</p> : (
            <Table>
              <TableHeader><TableRow>
                <TableHead>When</TableHead><TableHead>Resource</TableHead><TableHead>Status</TableHead>
                <TableHead>HTTP</TableHead><TableHead>Detail</TableHead>
              </TableRow></TableHeader>
              <TableBody>{deliveries.map(d => (
                <TableRow key={d.id}>
                  <TableCell className="text-xs">{new Date(d.delivered_at).toLocaleString()}</TableCell>
                  <TableCell><Badge variant="outline">{d.resource_type}</Badge></TableCell>
                  <TableCell>
                    {d.status === "delivered"
                      ? <span className="flex items-center gap-1 text-primary"><CheckCircle2 className="w-3 h-3" />delivered</span>
                      : <span className="flex items-center gap-1 text-destructive"><XCircle className="w-3 h-3" />failed</span>}
                  </TableCell>
                  <TableCell>{d.http_status ?? "—"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{d.error_message || d.payload_summary}</TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
