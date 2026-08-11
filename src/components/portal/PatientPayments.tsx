import { useState, useEffect } from "react";
import { DollarSign, CreditCard, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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

/**
 * Shows a patient the payments recorded against their account.
 *
 * It previously also offered to take one: a form collecting full card number,
 * expiry, CVV and cardholder name, a two-second `setTimeout` standing in for
 * processing, and then an insert of `status: "completed"` with a generated
 * reference number. No payment processor is integrated anywhere in this
 * codebase. Every such "payment" was money the practice never received but had
 * recorded as settled, corrupting accounts receivable, while the patient held a
 * receipt showing their bill paid.
 *
 * The card fields were the more urgent half. Collecting a PAN and CVV in a page
 * with no processor, no tokenisation and no PCI scope is a liability regardless
 * of what happens to the values afterwards — and a disclaimer sitting *below*
 * the Pay button is not consent to that.
 *
 * Recording payments taken through a real channel stays with the practice, which
 * already has that surface. When a processor is integrated, this is where it goes.
 */
export default function PatientPayments({ patientId }: PatientPaymentsProps) {
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);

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

  const totalPaid = payments.filter(p => p.status === "completed").reduce((sum, p) => sum + Number(p.amount), 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <DollarSign className="w-6 h-6 text-primary" />
          <h2 className="text-xl font-semibold text-foreground">Payments</h2>
        </div>
      </div>

      <Card>
        <CardContent className="pt-6 flex items-start gap-3">
          <CreditCard className="w-5 h-5 text-muted-foreground flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-foreground">Online payment isn't available yet</p>
            <p className="text-sm text-muted-foreground">
              To pay a balance, please contact the clinic. Payments you've already made
              are listed below.
            </p>
          </div>
        </CardContent>
      </Card>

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

    </div>
  );
}
