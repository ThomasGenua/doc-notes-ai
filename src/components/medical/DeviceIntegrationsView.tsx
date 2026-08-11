import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Activity, Bluetooth, Heart, Droplet, Footprints, Plus, Trash2, RefreshCw, AlertTriangle } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { toast } from "sonner";

type DeviceKind = "bp_cuff" | "glucose_meter" | "pulse_ox" | "wearable" | "scale";
type Source = "Apple Health" | "Fitbit" | "Withings" | "Omron" | "Dexcom" | "Manual";

interface Device {
  id: string;
  patientId: string;
  patientName: string;
  kind: DeviceKind;
  source: Source;
  serial: string;
  lastSync: string;
  status: "active" | "inactive";
}

interface Reading {
  id: string;
  deviceId: string;
  patientName: string;
  kind: DeviceKind;
  ts: string;
  value: number;
  value2?: number;
  unit: string;
}

const STORAGE = "ehr_devices_v1";
const READINGS = "ehr_device_readings_v1";

const KIND_LABELS: Record<DeviceKind, string> = {
  bp_cuff: "Blood Pressure Cuff",
  glucose_meter: "Glucose Meter",
  pulse_ox: "Pulse Oximeter",
  wearable: "Wearable (HR/Steps)",
  scale: "Smart Scale",
};

function loadJSON<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}

export function DeviceIntegrationsView() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [readings, setReadings] = useState<Reading[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState({ patientName: "", kind: "bp_cuff" as DeviceKind, source: "Omron" as Source, serial: "" });

  useEffect(() => {
    const stored = loadJSON<Device[]>(STORAGE, []);

    // Every reading this screen ever held was produced by its own Sync button,
    // which generated random blood pressures, glucose values, oxygen
    // saturations and weights and wrote them out as though a device had
    // reported them. There is no other writer, so all of them are invented and
    // all of them are discarded here rather than left in a clinician's browser
    // looking like measurements.
    localStorage.removeItem(READINGS);
    setReadings([]);

    // Three devices belonging to invented patients used to be seeded on first
    // load. Anything the clinician paired themselves is keyed `d-<timestamp>`
    // and is kept; only the seeds go.
    const SEEDED = new Set(["d1", "d2", "d3"]);
    const real = stored.filter((d) => !SEEDED.has(d.id));
    if (real.length !== stored.length) localStorage.setItem(STORAGE, JSON.stringify(real));
    setDevices(real);
  }, []);

  const persist = (d: Device[], r: Reading[]) => {
    setDevices(d); setReadings(r);
    localStorage.setItem(STORAGE, JSON.stringify(d));
    localStorage.setItem(READINGS, JSON.stringify(r));
  };

  // sync() used to fabricate a week of readings per device — systolic
  // 118-136, glucose 90-170, SpO2 95-99 — persist them, and report "Synced 7
  // readings from Dexcom". They were plausible values in clinical ranges,
  // attributed to a named patient and a named device, and a clinician acting
  // on an invented glucose result has been given a reason to change treatment
  // by software rather than by the patient.
  //
  // No device integration exists. Rather than label the invention, the action
  // is gone: there is no version of writing made-up measurements into a chart
  // that a caveat makes acceptable.

  const addDevice = () => {
    if (!form.patientName || !form.serial) { toast.error("Patient and serial required"); return; }
    const d: Device = { id: `d-${Date.now()}`, patientId: `p-${Date.now()}`, patientName: form.patientName, kind: form.kind, source: form.source, serial: form.serial, lastSync: new Date().toISOString(), status: "active" };
    persist([d, ...devices], readings);
    setForm({ patientName: "", kind: "bp_cuff", source: "Omron", serial: "" });
    setShowForm(false);
    toast.success("Device paired");
  };

  const remove = (id: string) => {
    persist(devices.filter(d => d.id !== id), readings.filter(r => r.deviceId !== id));
    if (selected === id) setSelected(null);
  };

  const selectedDevice = devices.find(d => d.id === selected);
  const chartData = useMemo(() => {
    if (!selectedDevice) return [];
    return readings.filter(r => r.deviceId === selectedDevice.id).sort((a, b) => a.ts.localeCompare(b.ts)).map(r => ({
      date: new Date(r.ts).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      value: r.value,
      value2: r.value2,
    }));
  }, [selectedDevice, readings]);

  return (
    <div className="flex-1 overflow-auto p-6 space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><Bluetooth className="w-6 h-6 text-primary" /> Device & Wearable Integrations</h1>
          <p className="text-muted-foreground text-sm">Record which BP cuffs, glucose meters, pulse oximeters, scales and wearables a patient uses.</p>
        </div>
        <Button onClick={() => setShowForm(!showForm)}><Plus className="w-4 h-4 mr-1" /> Pair Device</Button>
      </div>

      {/* Stated at the top rather than only on the disabled button, because the
          previous version of this screen presented invented measurements as
          device data and anyone returning to it is owed the correction. */}
      <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
        <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0 text-warning" />
        <span>
          <strong>No device integration is connected.</strong> Devices can be recorded here, but no
          readings are pulled from them. Any readings this screen showed previously were generated
          by the application, not measured — they have been removed.
        </span>
      </div>

      {showForm && (
        <Card>
          <CardHeader><CardTitle className="text-base">New Device</CardTitle></CardHeader>
          <CardContent className="grid md:grid-cols-4 gap-3">
            <div><Label>Patient</Label><Input value={form.patientName} onChange={e => setForm({ ...form, patientName: e.target.value })} placeholder="Patient name" /></div>
            <div><Label>Kind</Label>
              <Select value={form.kind} onValueChange={(v: DeviceKind) => setForm({ ...form, kind: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(KIND_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Source</Label>
              <Select value={form.source} onValueChange={(v: Source) => setForm({ ...form, source: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(["Apple Health", "Fitbit", "Withings", "Omron", "Dexcom", "Manual"] as Source[]).map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label>Serial / Device ID</Label><Input value={form.serial} onChange={e => setForm({ ...form, serial: e.target.value })} placeholder="e.g. OM-8821-A" /></div>
            <div className="md:col-span-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
              <Button onClick={addDevice}>Pair</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-1">
          <CardHeader><CardTitle className="text-base">Paired Devices</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {devices.length === 0 && <p className="text-sm text-muted-foreground">No devices paired yet.</p>}
            {devices.map(d => (
              <div key={d.id} onClick={() => setSelected(d.id)} className={`p-3 rounded-lg border cursor-pointer transition ${selected === d.id ? "border-primary bg-primary/5" : "border-border hover:bg-accent/30"}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-sm truncate">{d.patientName}</p>
                    <p className="text-xs text-muted-foreground truncate">{KIND_LABELS[d.kind]} · {d.source}</p>
                    <p className="text-xs text-muted-foreground">SN: {d.serial}</p>
                    <p className="text-xs text-muted-foreground mt-1">Last sync: {new Date(d.lastSync).toLocaleString()}</p>
                  </div>
                  <Badge variant={d.status === "active" ? "default" : "secondary"}>{d.status}</Badge>
                </div>
                <div className="flex gap-2 mt-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled
                    title="No device integration is connected. Readings cannot be pulled from this device yet."
                    onClick={(e) => e.stopPropagation()}
                  >
                    <RefreshCw className="w-3 h-3 mr-1" /> Sync
                  </Button>
                  <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); remove(d.id); }}><Trash2 className="w-3 h-3" /></Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base flex items-center gap-2">
            {selectedDevice?.kind === "bp_cuff" && <Heart className="w-4 h-4 text-destructive" />}
            {selectedDevice?.kind === "glucose_meter" && <Droplet className="w-4 h-4 text-info" />}
            {selectedDevice?.kind === "wearable" && <Footprints className="w-4 h-4 text-success" />}
            {!selectedDevice && <Activity className="w-4 h-4" />}
            {selectedDevice ? `${selectedDevice.patientName} · ${KIND_LABELS[selectedDevice.kind]}` : "Select a device"}
          </CardTitle></CardHeader>
          <CardContent>
            {!selectedDevice && <p className="text-sm text-muted-foreground">Pick a paired device to view trended readings.</p>}
            {selectedDevice && chartData.length === 0 && <p className="text-sm text-muted-foreground">No readings yet — click Sync.</p>}
            {selectedDevice && chartData.length > 0 && (
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="date" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                  <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} />
                  <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))" }} />
                  <Line type="monotone" dataKey="value" stroke="hsl(var(--primary))" strokeWidth={2} dot={{ r: 3 }} />
                  {chartData.some(d => d.value2 != null) && <Line type="monotone" dataKey="value2" stroke="hsl(var(--destructive))" strokeWidth={2} dot={{ r: 3 }} />}
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
