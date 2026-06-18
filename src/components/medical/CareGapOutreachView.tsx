import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Send, Users, Filter, History } from "lucide-react";
import { toast } from "sonner";

interface GapPatient {
  id: string;
  name: string;
  gap: string;
  dueDate: string;
  channel: "portal" | "sms" | "letter";
  lastContacted?: string;
}

interface Campaign {
  id: string;
  name: string;
  measure: string;
  channel: string;
  recipientCount: number;
  sentAt: string;
  responseRate: number;
}

const MEASURES = [
  { id: "a1c", label: "HbA1c overdue (diabetic)" },
  { id: "mammo", label: "Mammogram overdue (40+)" },
  { id: "colon", label: "Colonoscopy overdue (45+)" },
  { id: "flu", label: "Annual flu vaccine" },
  { id: "bp", label: "BP check overdue (HTN)" },
  { id: "ldl", label: "LDL screening (statin)" },
];

const SAMPLE_GAPS: Record<string, GapPatient[]> = {
  a1c: [
    { id: "p1", name: "Robert Chen", gap: "HbA1c >6mo", dueDate: "Overdue 45d", channel: "portal" },
    { id: "p2", name: "Maria Rodriguez", gap: "HbA1c >6mo", dueDate: "Overdue 12d", channel: "sms" },
    { id: "p3", name: "James Williams", gap: "HbA1c >6mo", dueDate: "Due 7d", channel: "portal" },
  ],
  mammo: [
    { id: "p4", name: "Linda Park", gap: "No mammo 2yr", dueDate: "Overdue 90d", channel: "letter" },
    { id: "p5", name: "Susan Kim", gap: "No mammo 2yr", dueDate: "Overdue 30d", channel: "portal" },
  ],
  colon: [
    { id: "p6", name: "Thomas Brown", gap: "No colon screen 10yr", dueDate: "Overdue 180d", channel: "letter" },
  ],
  flu: [
    { id: "p7", name: "Patricia Wong", gap: "No flu vaccine 2025", dueDate: "Season open", channel: "sms" },
    { id: "p8", name: "Robert Chen", gap: "No flu vaccine 2025", dueDate: "Season open", channel: "portal" },
  ],
  bp: [],
  ldl: [{ id: "p9", name: "Maria Rodriguez", gap: "No LDL 1yr", dueDate: "Overdue 60d", channel: "portal" }],
};

const STORAGE_KEY = "care_gap_campaigns_v1";

export function CareGapOutreachView() {
  const [measure, setMeasure] = useState("a1c");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [campaignName, setCampaignName] = useState("");
  const [message, setMessage] = useState(
    "Hi {{patient.firstName}}, our records show you're due for {{measure}}. Please schedule a visit at your convenience."
  );
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);

  useEffect(() => {
    try {
      setCampaigns(JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"));
    } catch {}
  }, []);

  const gaps = SAMPLE_GAPS[measure] || [];
  const toggleAll = () =>
    setSelected(selected.size === gaps.length ? new Set() : new Set(gaps.map((g) => g.id)));

  const send = () => {
    if (selected.size === 0) {
      toast.error("Select at least one patient");
      return;
    }
    const c: Campaign = {
      id: crypto.randomUUID(),
      name: campaignName || `${MEASURES.find((m) => m.id === measure)?.label} outreach`,
      measure,
      channel: "mixed",
      recipientCount: selected.size,
      sentAt: new Date().toISOString(),
      responseRate: 0,
    };
    const next = [c, ...campaigns];
    setCampaigns(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    toast.success(`Outreach queued for ${selected.size} patient${selected.size > 1 ? "s" : ""}`);
    setSelected(new Set());
    setCampaignName("");
  };

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Users className="w-6 h-6 text-primary" />
          Care Gap Outreach
        </h1>
        <p className="text-muted-foreground text-sm">
          Identify patients with overdue preventive care and send bulk reminders.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Filter className="w-4 h-4" /> Identify cohort
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Select value={measure} onValueChange={(v) => { setMeasure(v); setSelected(new Set()); }}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {MEASURES.map((m) => (
                <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="border rounded-md">
            <div className="flex items-center gap-3 p-3 border-b bg-muted/30">
              <Checkbox
                checked={gaps.length > 0 && selected.size === gaps.length}
                onCheckedChange={toggleAll}
              />
              <span className="text-sm font-medium">
                {selected.size} of {gaps.length} selected
              </span>
            </div>
            {gaps.length === 0 ? (
              <div className="p-6 text-center text-muted-foreground text-sm">
                No patients with this gap.
              </div>
            ) : (
              gaps.map((g) => (
                <div key={g.id} className="flex items-center gap-3 p-3 border-b last:border-0">
                  <Checkbox
                    checked={selected.has(g.id)}
                    onCheckedChange={(c) => {
                      const next = new Set(selected);
                      c ? next.add(g.id) : next.delete(g.id);
                      setSelected(next);
                    }}
                  />
                  <div className="flex-1">
                    <div className="font-medium text-sm">{g.name}</div>
                    <div className="text-xs text-muted-foreground">{g.gap} · {g.dueDate}</div>
                  </div>
                  <Badge variant="outline" className="capitalize">{g.channel}</Badge>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Compose outreach</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input
            placeholder="Campaign name"
            value={campaignName}
            onChange={(e) => setCampaignName(e.target.value)}
          />
          <Textarea
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Message body (supports {{patient.firstName}}, {{measure}})"
          />
          <Button onClick={send} disabled={selected.size === 0} className="gap-2">
            <Send className="w-4 h-4" /> Send to {selected.size} patient{selected.size === 1 ? "" : "s"}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="w-4 h-4" /> Recent campaigns
          </CardTitle>
        </CardHeader>
        <CardContent>
          {campaigns.length === 0 ? (
            <p className="text-sm text-muted-foreground">No campaigns yet.</p>
          ) : (
            <div className="space-y-2">
              {campaigns.map((c) => (
                <div key={c.id} className="flex items-center justify-between p-3 border rounded-md">
                  <div>
                    <div className="font-medium text-sm">{c.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {new Date(c.sentAt).toLocaleString()} · {c.recipientCount} recipients
                    </div>
                  </div>
                  <Badge>{c.responseRate}% responded</Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
