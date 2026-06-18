import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Inbox, Send, Paperclip, ShieldCheck, Reply } from "lucide-react";
import { toast } from "sonner";

interface DirectMsg {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  body: string;
  attachments: string[];
  sentAt: string;
  readAt?: string;
  direction: "in" | "out";
}

const STORAGE_KEY = "direct_messages_v1";
const ME = "dr.smith@direct.lovableclinic.org";

const SEED: DirectMsg[] = [
  {
    id: "m1", threadId: "t1",
    from: "dr.patel@direct.cardiogroup.org", to: ME,
    subject: "Cardiology consult — R. Chen",
    body: "Saw Mr. Chen today. Recommend uptitrating his lisinopril to 20mg, repeat echo in 6 months. Full note attached.",
    attachments: ["consult_note_chen.pdf"], sentAt: new Date(Date.now() - 3600e3).toISOString(),
    direction: "in",
  },
  {
    id: "m2", threadId: "t2",
    from: "dr.lee@direct.derm.org", to: ME,
    subject: "Re: Skin lesion biopsy result",
    body: "Path returned: basal cell carcinoma, margins clear. No further treatment needed at this time.",
    attachments: ["pathology_report.pdf"], sentAt: new Date(Date.now() - 86400e3).toISOString(),
    readAt: new Date(Date.now() - 80000e3).toISOString(),
    direction: "in",
  },
];

export function DirectMessagingInboxView() {
  const [msgs, setMsgs] = useState<DirectMsg[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      setMsgs(stored ?? SEED);
    } catch { setMsgs(SEED); }
  }, []);

  const save = (next: DirectMsg[]) => {
    setMsgs(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  };

  const openMsg = (id: string) => {
    setSelected(id);
    setComposing(false);
    save(msgs.map((m) => (m.id === id && !m.readAt ? { ...m, readAt: new Date().toISOString() } : m)));
  };

  const send = () => {
    if (!to.includes("@") || !subject || !body) {
      toast.error("Recipient, subject, and body required");
      return;
    }
    const m: DirectMsg = {
      id: crypto.randomUUID(), threadId: crypto.randomUUID(),
      from: ME, to, subject, body, attachments: [],
      sentAt: new Date().toISOString(), direction: "out",
    };
    save([m, ...msgs]);
    toast.success("Message sent securely");
    setComposing(false);
    setTo(""); setSubject(""); setBody("");
  };

  const reply = (orig: DirectMsg) => {
    setComposing(true);
    setSelected(null);
    setTo(orig.from);
    setSubject(orig.subject.startsWith("Re:") ? orig.subject : `Re: ${orig.subject}`);
    setBody(`\n\n---\nOn ${new Date(orig.sentAt).toLocaleString()}, ${orig.from} wrote:\n> ${orig.body}`);
  };

  const inbox = msgs.filter((m) => m.direction === "in");
  const sent = msgs.filter((m) => m.direction === "out");
  const unreadCount = inbox.filter((m) => !m.readAt).length;
  const current = selected ? msgs.find((m) => m.id === selected) : null;

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Inbox className="w-6 h-6 text-primary" />
            Secure Direct Messaging
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
          </h1>
          <p className="text-muted-foreground text-sm">
            Your Direct address: <code className="text-xs">{ME}</code>
          </p>
        </div>
        <Button onClick={() => { setComposing(true); setSelected(null); }} className="gap-2">
          <Send className="w-4 h-4" /> Compose
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="md:col-span-1">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Inbox {unreadCount > 0 && <Badge className="ml-2">{unreadCount}</Badge>}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 max-h-[500px] overflow-y-auto">
            {inbox.length === 0 && <p className="text-sm text-muted-foreground">Empty.</p>}
            {inbox.map((m) => (
              <button
                key={m.id}
                onClick={() => openMsg(m.id)}
                className={`w-full text-left p-2 rounded-md border ${selected === m.id ? "bg-accent" : "hover:bg-muted/50"} ${!m.readAt ? "border-primary/40" : ""}`}
              >
                <div className="text-xs text-muted-foreground truncate">{m.from}</div>
                <div className={`text-sm truncate ${!m.readAt ? "font-semibold" : ""}`}>{m.subject}</div>
                <div className="text-xs text-muted-foreground">{new Date(m.sentAt).toLocaleDateString()}</div>
              </button>
            ))}
            <div className="pt-3 border-t mt-3">
              <div className="text-xs font-medium text-muted-foreground mb-1">Sent</div>
              {sent.map((m) => (
                <button key={m.id} onClick={() => openMsg(m.id)}
                  className={`w-full text-left p-2 rounded-md ${selected === m.id ? "bg-accent" : "hover:bg-muted/50"}`}>
                  <div className="text-xs text-muted-foreground truncate">To: {m.to}</div>
                  <div className="text-sm truncate">{m.subject}</div>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          {composing ? (
            <>
              <CardHeader><CardTitle className="text-base">New Direct message</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <Input placeholder="To (provider@direct.address.org)" value={to} onChange={(e) => setTo(e.target.value)} />
                <Input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
                <Textarea rows={10} placeholder="Message" value={body} onChange={(e) => setBody(e.target.value)} />
                <div className="flex gap-2">
                  <Button onClick={send} className="gap-2"><Send className="w-4 h-4" /> Send</Button>
                  <Button variant="outline" onClick={() => setComposing(false)}>Cancel</Button>
                </div>
              </CardContent>
            </>
          ) : current ? (
            <>
              <CardHeader>
                <CardTitle className="text-base">{current.subject}</CardTitle>
                <div className="text-xs text-muted-foreground">
                  {current.direction === "in" ? `From: ${current.from}` : `To: ${current.to}`}
                  {" · "}{new Date(current.sentAt).toLocaleString()}
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="whitespace-pre-wrap text-sm">{current.body}</div>
                {current.attachments.length > 0 && (
                  <div className="space-y-1">
                    {current.attachments.map((a) => (
                      <div key={a} className="flex items-center gap-2 p-2 border rounded-md text-sm">
                        <Paperclip className="w-3 h-3" /> {a}
                      </div>
                    ))}
                  </div>
                )}
                {current.direction === "in" && (
                  <Button onClick={() => reply(current)} variant="outline" className="gap-2">
                    <Reply className="w-4 h-4" /> Reply
                  </Button>
                )}
              </CardContent>
            </>
          ) : (
            <CardContent className="pt-6 text-center text-muted-foreground text-sm">
              Select a message or compose a new one.
            </CardContent>
          )}
        </Card>
      </div>
    </div>
  );
}
