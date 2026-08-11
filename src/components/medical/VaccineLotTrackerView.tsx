import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Syringe, AlertTriangle, Plus, Minus } from "lucide-react";
import { toast } from "sonner";

interface Lot {
  id: string;
  vaccine: string;
  manufacturer: string;
  lotNumber: string;
  expiryDate: string;
  quantityOnHand: number;
  initialQuantity: number;
}

const VACCINES = [
  { v: "Influenza (Fluzone HD)", m: "Sanofi" },
  { v: "COVID-19 (Spikevax 2025-26)", m: "Moderna" },
  { v: "Tdap (Adacel)", m: "Sanofi" },
  { v: "Pneumococcal (Prevnar 20)", m: "Pfizer" },
  { v: "Shingles (Shingrix)", m: "GSK" },
  { v: "MMR (M-M-R II)", m: "Merck" },
  { v: "HPV (Gardasil 9)", m: "Merck" },
  { v: "RSV (Abrysvo)", m: "Pfizer" },
];

const STORAGE_KEY = "vaccine_lots_v1";

function daysUntil(iso: string) {
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
}

export function VaccineLotTrackerView() {
  const [lots, setLots] = useState<Lot[]>([]);
  const [vaccine, setVaccine] = useState(VACCINES[0].v);
  const [lotNumber, setLotNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [qty, setQty] = useState("10");

  useEffect(() => {
    try {
      setLots(JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"));
    } catch {}
  }, []);

  const save = (next: Lot[]) => {
    setLots(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  };

  const addLot = () => {
    if (!lotNumber.trim() || !expiryDate || !qty) {
      toast.error("Fill all fields");
      return;
    }
    const m = VACCINES.find((x) => x.v === vaccine)!;
    const lot: Lot = {
      id: crypto.randomUUID(),
      vaccine,
      manufacturer: m.m,
      lotNumber: lotNumber.trim().toUpperCase(),
      expiryDate,
      quantityOnHand: parseInt(qty),
      initialQuantity: parseInt(qty),
    };
    save([lot, ...lots]);
    toast.success(`Lot ${lot.lotNumber} added`);
    setLotNumber("");
    setExpiryDate("");
    setQty("10");
  };

  const adjust = (id: string, delta: number) => {
    save(
      lots.map((l) =>
        l.id === id ? { ...l, quantityOnHand: Math.max(0, l.quantityOnHand + delta) } : l
      )
    );
    // Was "Dose administered", which is a clinical claim this screen cannot
    // make: it decrements clinic stock and writes no immunization record, so a
    // dose counted here is not a dose on anyone's chart.
    if (delta < 0) toast.success("Stock decremented — record the immunization on the patient's chart");
  };

  const sorted = useMemo(
    () => [...lots].sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)),
    [lots]
  );

  const expiringSoon = sorted.filter((l) => daysUntil(l.expiryDate) <= 60 && l.quantityOnHand > 0);
  const lowStock = sorted.filter((l) => l.quantityOnHand > 0 && l.quantityOnHand <= 3);

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Syringe className="w-6 h-6 text-primary" />
          Vaccine Lot Tracker
        </h1>
        <p className="text-muted-foreground text-sm">
          Track vaccine inventory by lot number and expiration.
        </p>
      </div>

      {(expiringSoon.length > 0 || lowStock.length > 0) && (
        <Card className="border-warning/30 bg-warning/10">
          <CardContent className="pt-4 space-y-2">
            {expiringSoon.map((l) => (
              <div key={"e" + l.id} className="flex items-center gap-2 text-sm">
                <AlertTriangle className="w-4 h-4 text-warning" />
                <span><strong>{l.vaccine}</strong> lot {l.lotNumber} expires in {daysUntil(l.expiryDate)}d</span>
              </div>
            ))}
            {lowStock.map((l) => (
              <div key={"l" + l.id} className="flex items-center gap-2 text-sm">
                <AlertTriangle className="w-4 h-4 text-warning" />
                <span>Low stock: <strong>{l.vaccine}</strong> ({l.quantityOnHand} left)</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">Receive new lot</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Select value={vaccine} onValueChange={setVaccine}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {VACCINES.map((v) => <SelectItem key={v.v} value={v.v}>{v.v}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input placeholder="Lot number" value={lotNumber} onChange={(e) => setLotNumber(e.target.value)} />
          <Input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
          <Input type="number" min="1" placeholder="Quantity" value={qty} onChange={(e) => setQty(e.target.value)} />
          <Button onClick={addLot} className="gap-2 md:col-span-2"><Plus className="w-4 h-4" /> Add lot</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">On-hand inventory ({sorted.length})</CardTitle></CardHeader>
        <CardContent>
          {sorted.length === 0 ? (
            <p className="text-sm text-muted-foreground">No lots tracked.</p>
          ) : (
            <div className="space-y-2">
              {sorted.map((l) => {
                const days = daysUntil(l.expiryDate);
                const expired = days < 0;
                return (
                  <div key={l.id} className="flex flex-wrap items-center gap-3 p-3 border rounded-md">
                    <div className="flex-1 min-w-0 basis-full sm:basis-auto">
                      <div className="font-medium text-sm truncate">{l.vaccine}</div>
                      <div className="text-xs text-muted-foreground truncate">
                        {l.manufacturer} · Lot {l.lotNumber} · Exp {l.expiryDate}
                        {" "}
                        <span className={expired ? "text-destructive font-medium" : days <= 60 ? "text-warning" : ""}>
                          ({expired ? "EXPIRED" : `${days}d`})
                        </span>
                      </div>
                    </div>
                    <Badge variant={l.quantityOnHand <= 3 ? "destructive" : "secondary"}>
                      {l.quantityOnHand}/{l.initialQuantity}
                    </Badge>
                    <div className="flex gap-2 ml-auto">
                      <Button size="icon" variant="outline" onClick={() => adjust(l.id, -1)} disabled={l.quantityOnHand === 0}>
                        <Minus className="w-3 h-3" />
                      </Button>
                      <Button size="icon" variant="outline" onClick={() => adjust(l.id, 1)}>
                        <Plus className="w-3 h-3" />
                      </Button>
                    </div>
                  </div>

                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
