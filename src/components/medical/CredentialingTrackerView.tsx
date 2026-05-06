import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { Shield, Plus, AlertTriangle } from "lucide-react";
import { format, differenceInDays } from "date-fns";
import { TableSkeleton } from "@/components/TableSkeleton";

const CREDENTIAL_TYPES = [
  { value: "medical_license", label: "Medical License" },
  { value: "dea", label: "DEA Registration" },
  { value: "board_cert", label: "Board Certification" },
  { value: "cme", label: "CME Credits" },
  { value: "malpractice", label: "Malpractice Insurance" },
  { value: "npi", label: "NPI" },
  { value: "other", label: "Other" },
];

export function CredentialingTrackerView() {
  const { user } = useAuth();
  const [credentials, setCredentials] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showDialog, setShowDialog] = useState(false);
  const [form, setForm] = useState({
    credential_type: "", credential_name: "", issuing_body: "", credential_number: "",
    issue_date: "", expiration_date: "", reminder_days: "90", notes: "",
  });

  useEffect(() => { if (user) fetchCredentials(); }, [user]);

  const fetchCredentials = async () => {
    if (!user) return;
    setLoading(true);
    const { data } = await supabase.from("provider_credentials").select("*").eq("physician_id", user.id).order("expiration_date");
    if (data) setCredentials(data);
    setLoading(false);
  };

  const handleAdd = async () => {
    if (!user || !form.credential_type || !form.credential_name) return;
    const { error } = await supabase.from("provider_credentials").insert({
      physician_id: user.id,
      credential_type: form.credential_type,
      credential_name: form.credential_name,
      issuing_body: form.issuing_body || null,
      credential_number: form.credential_number || null,
      issue_date: form.issue_date || null,
      expiration_date: form.expiration_date || null,
      reminder_days: parseInt(form.reminder_days) || 90,
      notes: form.notes || null,
    });
    if (error) { toast.error("Failed to add credential"); return; }
    toast.success("Credential added");
    setShowDialog(false);
    setForm({ credential_type: "", credential_name: "", issuing_body: "", credential_number: "", issue_date: "", expiration_date: "", reminder_days: "90", notes: "" });
    fetchCredentials();
  };

  const getStatusBadge = (cred: any) => {
    if (!cred.expiration_date) return <Badge variant="secondary">No Expiry</Badge>;
    const days = differenceInDays(new Date(cred.expiration_date), new Date());
    if (days < 0) return <Badge variant="destructive">Expired</Badge>;
    if (days <= (cred.reminder_days || 90)) return <Badge variant="outline" className="border-yellow-500 text-yellow-600">Expiring Soon</Badge>;
    return <Badge variant="secondary">Active</Badge>;
  };

  const expiringSoon = credentials.filter(c => {
    if (!c.expiration_date) return false;
    const days = differenceInDays(new Date(c.expiration_date), new Date());
    return days >= 0 && days <= (c.reminder_days || 90);
  });

  const expired = credentials.filter(c => {
    if (!c.expiration_date) return false;
    return differenceInDays(new Date(c.expiration_date), new Date()) < 0;
  });

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
            <Shield className="w-5 h-5 md:w-6 md:h-6 text-primary flex-shrink-0" /> Provider Credentialing
          </h1>
          <p className="text-sm text-muted-foreground">Track licenses, certifications, and CME credits</p>
        </div>
        <Dialog open={showDialog} onOpenChange={setShowDialog}>
          <DialogTrigger asChild><Button className="w-full sm:w-auto"><Plus className="w-4 h-4 mr-2" /> Add Credential</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Add Credential</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div><Label>Type</Label>
                <Select value={form.credential_type} onValueChange={v => setForm(f => ({ ...f, credential_type: v }))}>
                  <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                  <SelectContent>{CREDENTIAL_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Name</Label><Input value={form.credential_name} onChange={e => setForm(f => ({ ...f, credential_name: e.target.value }))} /></div>
              <div><Label>Issuing Body</Label><Input value={form.issuing_body} onChange={e => setForm(f => ({ ...f, issuing_body: e.target.value }))} /></div>
              <div><Label>Number</Label><Input value={form.credential_number} onChange={e => setForm(f => ({ ...f, credential_number: e.target.value }))} /></div>
              <div className="grid grid-cols-2 gap-2">
                <div><Label>Issue Date</Label><Input type="date" value={form.issue_date} onChange={e => setForm(f => ({ ...f, issue_date: e.target.value }))} /></div>
                <div><Label>Expiration</Label><Input type="date" value={form.expiration_date} onChange={e => setForm(f => ({ ...f, expiration_date: e.target.value }))} /></div>
              </div>
              <div><Label>Reminder (days before)</Label><Input type="number" value={form.reminder_days} onChange={e => setForm(f => ({ ...f, reminder_days: e.target.value }))} /></div>
              <div><Label>Notes</Label><Textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></div>
              <Button onClick={handleAdd} className="w-full">Save</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {(expired.length > 0 || expiringSoon.length > 0) && (
        <Card className="border-destructive">
          <CardContent className="pt-6">
            <div className="flex items-center gap-2 text-destructive mb-2"><AlertTriangle className="w-5 h-5" /> <span className="font-semibold">Attention Required</span></div>
            {expired.length > 0 && <p className="text-sm text-destructive">{expired.length} credential(s) expired</p>}
            {expiringSoon.length > 0 && <p className="text-sm text-yellow-600">{expiringSoon.length} credential(s) expiring soon</p>}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>All Credentials</CardTitle></CardHeader>
        <CardContent>
          {loading ? <TableSkeleton rows={4} /> : credentials.length === 0 ? (
            <p className="text-muted-foreground">No credentials tracked yet.</p>
          ) : (
            <div className="overflow-x-auto"><Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead><TableHead>Name</TableHead><TableHead>Number</TableHead>
                  <TableHead>Issuing Body</TableHead><TableHead>Expiration</TableHead><TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {credentials.map(c => (
                  <TableRow key={c.id}>
                    <TableCell><Badge variant="outline">{CREDENTIAL_TYPES.find(t => t.value === c.credential_type)?.label || c.credential_type}</Badge></TableCell>
                    <TableCell className="font-medium">{c.credential_name}</TableCell>
                    <TableCell>{c.credential_number || "—"}</TableCell>
                    <TableCell>{c.issuing_body || "—"}</TableCell>
                    <TableCell>{c.expiration_date ? format(new Date(c.expiration_date), "MM/dd/yyyy") : "N/A"}</TableCell>
                    <TableCell>{getStatusBadge(c)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table></div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
