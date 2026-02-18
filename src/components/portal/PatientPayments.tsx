import { useState, useEffect } from "react";
import { DollarSign, CreditCard, Loader2, CheckCircle, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { format } from "date-fns";

interface PatientPaymentsProps {
  patientId: string;
}

interface Payment {
  id: string;
  amount: number;
  payment_method: string;
  card_last_four: string | null;
  status: string;
  reference_number: string | null;
  notes: string | null;
  created_at: string;
}

export default function PatientPayments({ patientId }: PatientPaymentsProps) {
  const { toast } = useToast();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [showPayForm, setShowPayForm] = useState(false);
  const [amount, setAmount] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvv, setCvv] = useState("");
  const [nameOnCard, setNameOnCard] = useState("");
  const [processing, setProcessing] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const [lastPayment, setLastPayment] = useState<Payment | null>(null);

  useEffect(() => {
    fetchPayments();
  }, [patientId]);

  const fetchPayments = async () => {
    setLoading(true);
    const { data } = await supabase
      .from("patient_payments")
      .select("*")
      .eq("patient_id", patientId)
      .order("created_at", { ascending: false });
    setPayments((data as Payment[]) || []);
    setLoading(false);
  };

  const handlePayment = async () => {
    if (!amount || parseFloat(amount) <= 0) {
      toast({ title: "Invalid amount", variant: "destructive" });
      return;
    }
    if (cardNumber.length < 13) {
      toast({ title: "Invalid card number", variant: "destructive" });
      return;
    }

    setProcessing(true);
    // Simulate payment processing
    await new Promise(resolve => setTimeout(resolve, 2000));

    const refNum = `PAY-${Date.now().toString(36).toUpperCase()}`;
    const lastFour = cardNumber.slice(-4);

    const { data, error } = await supabase.from("patient_payments").insert({
      patient_id: patientId,
      amount: parseFloat(amount),
      payment_method: "card",
      card_last_four: lastFour,
      status: "completed",
      reference_number: refNum,
    }).select().single();

    if (error) {
      toast({ title: "Payment failed", description: error.message, variant: "destructive" });
    } else {
      setLastPayment(data as Payment);
      setShowPayForm(false);
      setShowReceipt(true);
      toast({ title: "Payment successful", description: `$${amount} processed successfully.` });
      setAmount(""); setCardNumber(""); setExpiry(""); setCvv(""); setNameOnCard("");
      fetchPayments();
    }
    setProcessing(false);
  };

  const totalPaid = payments.filter(p => p.status === "completed").reduce((sum, p) => sum + Number(p.amount), 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <DollarSign className="w-6 h-6 text-primary" />
          <h2 className="text-xl font-semibold text-foreground">Payments</h2>
        </div>
        <Button onClick={() => setShowPayForm(true)}>
          <CreditCard className="w-4 h-4 mr-2" />
          Make a Payment
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Total Payments Made</p>
            <p className="text-2xl font-bold text-foreground">${totalPaid.toFixed(2)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Number of Payments</p>
            <p className="text-2xl font-bold text-foreground">{payments.length}</p>
          </CardContent>
        </Card>
      </div>

      {/* Payment History */}
      <Card>
        <CardHeader>
          <CardTitle>Payment History</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
            </div>
          ) : payments.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">No payments yet.</p>
          ) : (
            <div className="space-y-3">
              {payments.map(p => (
                <div key={p.id} className="flex items-center justify-between p-3 border border-border rounded-lg">
                  <div>
                    <p className="font-medium text-foreground">${Number(p.amount).toFixed(2)}</p>
                    <p className="text-sm text-muted-foreground">
                      {format(new Date(p.created_at), "MMM d, yyyy")} • {p.card_last_four ? `•••• ${p.card_last_four}` : p.payment_method}
                    </p>
                    {p.reference_number && <p className="text-xs text-muted-foreground">Ref: {p.reference_number}</p>}
                  </div>
                  <Badge variant={p.status === "completed" ? "default" : p.status === "failed" ? "destructive" : "outline"}>
                    {p.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Payment Form Dialog */}
      <Dialog open={showPayForm} onOpenChange={setShowPayForm}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Make a Payment</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Payment Amount ($)</Label>
              <Input type="number" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" min="0.01" step="0.01" />
            </div>
            <div className="space-y-2">
              <Label>Name on Card</Label>
              <Input value={nameOnCard} onChange={e => setNameOnCard(e.target.value)} placeholder="John Doe" />
            </div>
            <div className="space-y-2">
              <Label>Card Number</Label>
              <Input value={cardNumber} onChange={e => setCardNumber(e.target.value.replace(/\D/g, "").slice(0, 16))} placeholder="4111 1111 1111 1111" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Expiry</Label>
                <Input value={expiry} onChange={e => setExpiry(e.target.value)} placeholder="MM/YY" maxLength={5} />
              </div>
              <div className="space-y-2">
                <Label>CVV</Label>
                <Input value={cvv} onChange={e => setCvv(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="123" type="password" />
              </div>
            </div>
            <Button className="w-full" onClick={handlePayment} disabled={processing || !amount || !cardNumber}>
              {processing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CreditCard className="w-4 h-4 mr-2" />}
              {processing ? "Processing..." : `Pay $${amount || "0.00"}`}
            </Button>
            <p className="text-xs text-muted-foreground text-center">
              This is a simulated payment. No actual charge will be made.
            </p>
          </div>
        </DialogContent>
      </Dialog>

      {/* Receipt Dialog */}
      <Dialog open={showReceipt} onOpenChange={setShowReceipt}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle className="w-5 h-5 text-green-500" />
              Payment Receipt
            </DialogTitle>
          </DialogHeader>
          {lastPayment && (
            <div className="space-y-4">
              <div className="bg-muted p-4 rounded-lg space-y-2">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Amount</span>
                  <span className="font-bold text-foreground">${Number(lastPayment.amount).toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Reference</span>
                  <span className="font-mono text-sm text-foreground">{lastPayment.reference_number}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Card</span>
                  <span className="text-foreground">•••• {lastPayment.card_last_four}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Date</span>
                  <span className="text-foreground">{format(new Date(lastPayment.created_at), "MMM d, yyyy h:mm a")}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Status</span>
                  <Badge variant="default">Completed</Badge>
                </div>
              </div>
              <Button variant="outline" className="w-full" onClick={() => setShowReceipt(false)}>Close</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
