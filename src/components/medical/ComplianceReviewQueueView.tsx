import { useEffect, useMemo, useState } from "react";
import { format, isAfter, subDays } from "date-fns";
import { AlertTriangle, CheckCircle2, Clock, Download, FileText, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditReviews, AuditReviewStatus } from "@/hooks/useAuditReviews";
import { getAuditExportDetails } from "@/utils/auditExportUtils";

interface AuditLogRow {
  id: string;
  action: string;
  table_name: string;
  patient_name?: string | null;
  physician_id: string;
  new_values?: Record<string, unknown> | null;
  created_at: string;
}

type QueueTab = "needs-review" | "flagged" | "reviewed-week" | "all";

const statusLabel: Record<AuditReviewStatus, string> = {
  reviewed: "Reviewed",
  flagged: "Flagged",
  needs_follow_up: "Needs follow-up",
};

export function ComplianceReviewQueueView() {
  const { user } = useAuth();
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<QueueTab>("needs-review");
  const { reviewsByLogId, saveReview } = useAuditReviews(logs.map(log => log.id));

  useEffect(() => {
    if (!user) return;
    const fetchLogs = async () => {
      setLoading(true);
      const { data, error } = await supabase
        .from("audit_logs")
        .select("*")
        .eq("physician_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1000);

      if (error) console.error("Error fetching review queue:", error);
      setLogs((data || []) as AuditLogRow[]);
      setLoading(false);
    };
    fetchLogs();
  }, [user]);

  const queueLogs = useMemo(() => {
    const weekStart = subDays(new Date(), 7);
    return logs.filter(log => {
      const review = reviewsByLogId[log.id];
      const isPdfExport = log.action === "export";
      const isDelete = log.action === "delete";
      const reviewedThisWeek = review && isAfter(review.reviewedAt, weekStart);

      if (activeTab === "needs-review") return !review && (isPdfExport || isDelete);
      if (activeTab === "flagged") return review?.status === "flagged" || review?.status === "needs_follow_up";
      if (activeTab === "reviewed-week") return Boolean(reviewedThisWeek);
      return true;
    });
  }, [activeTab, logs, reviewsByLogId]);

  const pdfNeedsReview = logs.filter(log => log.action === "export" && !reviewsByLogId[log.id]).length;
  const flagged = Object.values(reviewsByLogId).filter(review => review.status === "flagged" || review.status === "needs_follow_up").length;
  const deleteNeedsReview = logs.filter(log => log.action === "delete" && !reviewsByLogId[log.id]).length;
  const reviewedWeek = Object.values(reviewsByLogId).filter(review => isAfter(review.reviewedAt, subDays(new Date(), 7))).length;

  const quickReview = async (logId: string, status: AuditReviewStatus) => {
    await saveReview(logId, status);
  };

  const renderLog = (log: AuditLogRow) => {
    const review = reviewsByLogId[log.id];
    const details = getAuditExportDetails({
      id: log.id,
      action: log.action,
      tableName: log.table_name,
      physicianId: log.physician_id,
      newValues: log.new_values || undefined,
      createdAt: new Date(log.created_at),
    });

    return (
      <div key={log.id} className="flex flex-col gap-3 rounded-lg border border-border p-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={log.action === "delete" ? "destructive" : "outline"} className="capitalize">{log.action}</Badge>
            <Badge variant="secondary">{log.table_name.replace(/_/g, " ")}</Badge>
            {details?.templateLabel && <Badge variant="outline">{details.templateLabel}</Badge>}
            {review && <Badge variant={review.status === "reviewed" ? "secondary" : "destructive"}>{statusLabel[review.status]}</Badge>}
          </div>
          <div className="text-sm text-muted-foreground">
            {log.patient_name && <span>Patient: {log.patient_name} · </span>}
            <span>{format(new Date(log.created_at), "MMM d, yyyy h:mm a")}</span>
          </div>
          {details?.fileName && <p className="truncate text-xs text-muted-foreground">{details.fileName}</p>}
          {review?.note && <p className="text-xs text-muted-foreground">Reviewer note: {review.note}</p>}
        </div>
        <div className="flex flex-wrap gap-2 md:justify-end">
          <Button size="sm" variant="outline" onClick={() => quickReview(log.id, "reviewed")}><CheckCircle2 className="mr-2 h-4 w-4" />Reviewed</Button>
          <Button size="sm" variant="outline" onClick={() => quickReview(log.id, "needs_follow_up")}><Clock className="mr-2 h-4 w-4" />Follow-up</Button>
          <Button size="sm" variant="outline" onClick={() => quickReview(log.id, "flagged")}><AlertTriangle className="mr-2 h-4 w-4" />Flag</Button>
        </div>
      </div>
    );
  };

  if (loading) return <div className="flex-1 flex items-center justify-center text-muted-foreground">Loading review queue...</div>;

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground"><ShieldCheck className="h-6 w-6 text-primary" />Compliance Review Queue</h1>
        <p className="text-muted-foreground">Focused audit events that need reviewer attention</p>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Card><CardContent className="p-4"><p className="text-2xl font-semibold text-foreground">{pdfNeedsReview}</p><p className="text-xs text-muted-foreground">PDF exports pending</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-2xl font-semibold text-foreground">{deleteNeedsReview}</p><p className="text-xs text-muted-foreground">Deletes pending</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-2xl font-semibold text-foreground">{flagged}</p><p className="text-xs text-muted-foreground">Flagged items</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-2xl font-semibold text-foreground">{reviewedWeek}</p><p className="text-xs text-muted-foreground">Reviewed this week</p></CardContent></Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm"><FileText className="h-4 w-4" />Review worklist</CardTitle>
        </CardHeader>
        <CardContent>
          <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as QueueTab)}>
            <TabsList className="flex h-auto flex-wrap justify-start">
              <TabsTrigger value="needs-review"><Download className="mr-2 h-4 w-4" />Needs review</TabsTrigger>
              <TabsTrigger value="flagged"><AlertTriangle className="mr-2 h-4 w-4" />Flagged</TabsTrigger>
              <TabsTrigger value="reviewed-week"><CheckCircle2 className="mr-2 h-4 w-4" />Reviewed this week</TabsTrigger>
              <TabsTrigger value="all">All events</TabsTrigger>
            </TabsList>
            <TabsContent value={activeTab} className="mt-4 space-y-3">
              {queueLogs.length === 0 ? (
                <div className="py-10 text-center text-muted-foreground">No events in this queue</div>
              ) : queueLogs.map(renderLog)}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
