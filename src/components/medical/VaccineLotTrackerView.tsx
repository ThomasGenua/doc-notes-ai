import { useState, useEffect, useMemo, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Syringe, AlertTriangle, Plus, Minus, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

/**
 * Practice vaccine stock, by lot.
 *
 * This lived in localStorage under 'vaccine_lots_v1' until
 * 20260812010000_vaccine-lots-table.sql. The data is not PHI — no patient is
 * named in any row, and the record of who received a lot is in
 * `immunizations` — but both jobs this screen does depend on the data being
 * shared and durable, and a browser profile is neither.
 *
 * The expiry warning is the one that matters. It is the control between a
 * fridge and a patient receiving an expired dose, and held per-browser it was
 * simply absent for any clinician who had not personally typed the lot in, on
 * any second machine, and after any cache clear — while the vials were still
 * in the fridge. A safety check that is silently missing is worse than one
 * never offered, because the shelf looks identical either way.
 */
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

function daysUntil(iso: string) {
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
}

/** Maps a database row to the shape this screen renders. */
function toLot(row: Record<string, any>): Lot {
  return {
    id: row.id,
    vaccine: row.vaccine,
    manufacturer: row.manufacturer ?? "",
    lotNumber: row.lot_number,
    expiryDate: row.expiry_date,
    quantityOnHand: row.quantity_on_hand,
    initialQuantity: row.initial_quantity,
  };
}

export function VaccineLotTrackerView() {
  const { user } = useAuth();
  const [lots, setLots] = useState<Lot[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [vaccine, setVaccine] = useState(VACCINES[0].v);
  const [lotNumber, setLotNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [qty, setQty] = useState("10");

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("vaccine_lots")
      .select("*")
      .order("expiry_date", { ascending: true });
    if (error) {
      // Surfaced rather than swallowed. The previous localStorage read caught
      // and ignored every failure, which rendered an empty inventory that was
      // indistinguishable from a genuinely empty fridge — and an empty
      // inventory raises no expiry warnings.
      toast.error("Could not load vaccine inventory");
    } else {
      setLots((data ?? []).map(toLot));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const addLot = async () => {
    if (!lotNumber.trim() || !expiryDate || !qty) {
      toast.error("Fill all fields");
      return;
    }
    const quantity = parseInt(qty, 10);
    if (!Number.isFinite(quantity) || quantity < 1) {
      toast.error("Quantity must be a positive number");
      return;
    }

    setSaving(true);
    const m = VACCINES.find((x) => x.v === vaccine)!;
    const { data, error } = await supabase
      .from("vaccine_lots")
      .insert({
        physician_id: user?.id,
        vaccine,
        manufacturer: m.m,
        lot_number: lotNumber.trim().toUpperCase(),
        expiry_date: expiryDate,
        quantity_on_hand: quantity,
        initial_quantity: quantity,
      })
      .select()
      .single();
    setSaving(false);

    if (error || !data) {
      toast.error("Could not save the lot");
      return;
    }

    setLots((prev) => [...prev, toLot(data)].sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)));
    toast.success(`Lot ${data.lot_number} added`);
    setLotNumber("");
    setExpiryDate("");
    setQty("10");
  };

  const adjust = async (id: string, delta: number) => {
    const current = lots.find((l) => l.id === id);
    if (!current) return;
    const next = Math.max(0, current.quantityOnHand + delta);

    // Optimistic, then reconciled: a stock button should feel immediate, and a
    // failed write puts the old count back rather than leaving the screen
    // showing a number the database does not hold.
    setLots((prev) => prev.map((l) => (l.id === id ? { ...l, quantityOnHand: next } : l)));

    const { error } = await supabase
      .from("vaccine_lots")
      .update({ quantity_on_hand: next })
      .eq("id", id);

    if (error) {
      setLots((prev) => prev.map((l) => (l.id === id ? current : l)));
      toast.error("Could not update stock");
      return;
    }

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
          <Button onClick={() => void addLot()} disabled={saving} className="gap-2 md:col-span-2">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add lot
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">On-hand inventory ({sorted.length})</CardTitle></CardHeader>
        <CardContent>
          {loading ? (
            // Distinguished from "no lots tracked": an empty fridge and an
            // inventory that has not loaded look the same, and only one of them
            // means there is nothing to warn about.
            <p className="text-sm text-muted-foreground flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />Loading inventory…
            </p>
          ) : sorted.length === 0 ? (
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
                      <Button size="icon" variant="outline" onClick={() => void adjust(l.id, -1)} disabled={l.quantityOnHand === 0}>
                        <Minus className="w-3 h-3" />
                      </Button>
                      <Button size="icon" variant="outline" onClick={() => void adjust(l.id, 1)}>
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
