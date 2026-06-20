import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Activity, Bluetooth, Heart, Droplet, Footprints, Plus, Trash2, RefreshCw } from "lucide-react";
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
    const d = loadJSON<Device[]>(STORAGE, []);
    const r = loadJSON<Reading[]>(READINGS, []);
    if (d.length === 0) {
      const seed: Device[] = [
        { id: "d1", patientId: "p1", patientName: "Emily Johnson", kind: "bp_cuff", source: "Omron", serial: "OM-8821-A", lastSync: new Date(Date.now() - 3600e3).toISOString(), status: "active" },
        { id: "d2", patientId: "p2", patientName: "Michael Chen", kind: "glucose_meter", source: "Dexcom", serial: "DX-G7-441", lastSync: new Date(Date.now() - 1800e3).toISOString(), status: "active" },
        { id: "d3", patientId: "p3", patientName: "Sarah Williams", kind: "wearable", source: "Apple Health", serial: "AW-9-S2", lastSync: new Date().toISOString(), status: "active" },
      ];
      setDevices(seed);
      localStorage.setItem(STORAGE, JSON.stringify(seed));
    } else setDevices(d);
    setReadings(r);
  }, []);

  const persist = (d: Device[], r: Reading[]) => {
    setDevices(d); setReadings(r);
    localStorage.setItem(STORAGE, JSON.stringify(d));
    localStorage.setItem(READINGS, JSON.stringify(r));
  };

  const sync = (device: Device) => {
    const now = Date.now();
    const generated: Reading[] = [];
    for (let i = 0; i < 7; i++) {
      const ts = new Date(now - (6 - i) * 86400e3).toISOString();
      if (device.kind === "bp_cuff") {
        generated.push({ id: `r-${device.id}-${i}-${Math.random()}`, deviceId: device.id, patientName: device.patientName, kind: device.kind, ts, value: 118 + Math.round(Math.random() * 18), value2: 72 + Math.round(Math.random() * 10), unit: "mmHg" });
      } else if (device.kind === "glucose_meter") {
        generated.push({ id: `r-${device.id}-${i}-${Math.random()}`, deviceId: device.id, patientName: device.patientName, kind: device.kind, ts, value: 90 + Math.round(Math.random() * 80), unit: "mg/dL" });
      } else if (device.kind === "wearable") {
        generated.push({ id: `r-${device.id}-${i}-${Math.random()}`, deviceId: device.id, patientName: device.patientName, kind: device.kind, ts, value: 60 + Math.round(Math.random() * 25), value2: 5000 + Math.round(Math.random() * 8000), unit: "bpm/steps" });
      } else if (device.kind === "pulse_ox") {
        generated.push({ id: `r-${device.id}-${i}-${Math.random()}`, deviceId: device.id, patientName: device.patientName, kind: device.kind, ts, value: 95 + Math.round(Math.random() * 4), unit: "%" });
      } else {
        generated.push({ id: `r-${device.id}-${i}-${Math.random()}`, deviceId: device.id, patientName: device.patientName, kind: device.kind, ts, value: 70 + Math.round(Math.random() * 4), unit: "kg" });
      }
    }
    const updated = devices.map(x => x.id === device.id ? { ...x, lastSync: new Date().toISOString() } : x);
    persist(updated, [...readings.filter(r => r.deviceId !== device.id), ...generated]);
    toast.success(`Synced ${generated.length} readings from ${device.source}`);
  };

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
          <p className="text-muted-foreground text-sm">Pair BP cuffs, glucose meters, pulse oximeters, scales, and wearables; sync readings into the vitals timeline.</p>
        </div>
        <Button onClick={() => setShowForm(!showForm)}><Plus className="w-4 h-4 mr-1" /> Pair Device</Button>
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
                  <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); sync(d); }}><RefreshCw className="w-3 h-3 mr-1" /> Sync</Button>
                  <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); remove(d.id); }}><Trash2 className="w-3 h-3" /></Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base flex items-center gap-2">
            {selectedDevice?.kind === "bp_cuff" && <Heart className="w-4 h-4 text-red-500" />}
            {selectedDevice?.kind === "glucose_meter" && <Droplet className="w-4 h-4 text-blue-500" />}
            {selectedDevice?.kind === "wearable" && <Footprints className="w-4 h-4 text-green-500" />}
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
