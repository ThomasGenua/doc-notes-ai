import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/EmptyState";
import { TableSkeleton } from "@/components/TableSkeleton";
import { 
  History, 
  Search, 
  FileText, 
  Users, 
  Calendar, 
  Pill,
  Plus,
  Pencil,
  Trash2,
  Eye,
  Download,
  Share2,
  Printer,
  CheckCircle2,
  AlertTriangle,
  Clock,
  XCircle
} from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { AuditReviewStatus, useAuditReviews } from "@/hooks/useAuditReviews";
import { format, startOfDay, subDays } from "date-fns";
import { exportAuditLogsToCSV, getAuditExportDetails, printAuditSummary } from "@/utils/auditExportUtils";
import { AuditIntegrityBadge } from "./AuditIntegrityBadge";

interface AuditLog {
  id: string;
  action: string;
  tableName: string;
  recordId?: string;
  patientId?: string;
  patientName?: string;
  physicianId?: string;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  createdAt: Date;
}

type DateRangeFilter = "today" | "7d" | "30d" | "custom" | "all";

export function AuditLogView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [actionFilter, setActionFilter] = useState<string>("all");
  const [tableFilter, setTableFilter] = useState<string>("all");
  const [dateRange, setDateRange] = useState<DateRangeFilter>("30d");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [reviewDialogLogId, setReviewDialogLogId] = useState<string | null>(null);
  const [reviewStatus, setReviewStatus] = useState<AuditReviewStatus>("reviewed");
  const [reviewNote, setReviewNote] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const { reviewsByLogId, saveReview, clearReview } = useAuditReviews(logs.map(log => log.id));

  useEffect(() => {
    if (user) {
      fetchLogs();
    }
  }, [user, actionFilter, tableFilter, dateRange, customStart, customEnd]);

  const fetchLogs = async () => {
    if (!user) return;
    setLoading(true);

    let query = api
      .from('audit_logs')
      .select('*')
      .eq('physician_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1000);

    if (actionFilter !== 'all') query = query.eq('action', actionFilter);
    if (tableFilter !== 'all') query = query.eq('table_name', tableFilter);

    const startDate = getDateRangeStart();
    if (startDate) query = query.gte('created_at', startDate.toISOString());
    if (dateRange === 'custom' && customEnd) {
      const endDate = new Date(customEnd);
      endDate.setHours(23, 59, 59, 999);
      query = query.lte('created_at', endDate.toISOString());
    }

    const { data, error } = await query;

    if (error) {
      console.error('Error fetching audit logs:', error);
    } else if (data) {
      setLogs(data.map(log => ({
        id: log.id,
        action: log.action,
        tableName: log.table_name,
        recordId: log.record_id || undefined,
        patientId: log.patient_id || undefined,
        patientName: log.patient_name || undefined,
        physicianId: log.physician_id || undefined,
        oldValues: log.old_values as Record<string, unknown> | undefined,
        newValues: log.new_values as Record<string, unknown> | undefined,
        createdAt: new Date(log.created_at),
      })));
    }

    setLoading(false);
  };

  const getDateRangeStart = () => {
    if (dateRange === 'today') return startOfDay(new Date());
    if (dateRange === '7d') return startOfDay(subDays(new Date(), 6));
    if (dateRange === '30d') return startOfDay(subDays(new Date(), 29));
    if (dateRange === 'custom' && customStart) return startOfDay(new Date(customStart));
    return null;
  };

  const getActionIcon = (action: string) => {
    switch (action) {
      case 'create': return Plus;
      case 'update': return Pencil;
      case 'delete': return Trash2;
      case 'view': return Eye;
      case 'export': return Download;
      case 'disclose': return Share2;
      default: return History;
    }
  };

  const getActionColor = (action: string) => {
    switch (action) {
      // Solid bg-<token> with text-<token> is one colour in light mode, so the
      // icon tile was a blank square. Tint the background in both themes.
      case 'create': return 'bg-success/10 text-success';
      case 'update': return 'bg-info/10 text-info';
      case 'delete': return 'bg-destructive/10 text-destructive';
      case 'view': return 'bg-muted text-muted-foreground';
      case 'export': return 'bg-info/20 text-info';
      // Disclosure to an external processor is the highest-scrutiny event in
      // the log, so it reads as a warning rather than blending into the rest.
      case 'disclose': return 'bg-warning/20 text-warning';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const getTableIcon = (table: string) => {
    switch (table) {
      case 'patients': return Users;
      case 'patient_notes': return FileText;
      case 'appointments': return Calendar;
      case 'prescriptions': return Pill;
      default: return FileText;
    }
  };

  const formatTableName = (table: string) => table.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());

  const filteredLogs = useMemo(() => logs.filter(log => {
    if (!search) return true;
    const searchLower = search.toLowerCase();
    const exportDetails = getAuditExportDetails(log);
    return (
      log.patientName?.toLowerCase().includes(searchLower) ||
      log.patientId?.toLowerCase().includes(searchLower) ||
      log.recordId?.toLowerCase().includes(searchLower) ||
      log.tableName.toLowerCase().includes(searchLower) ||
      log.action.toLowerCase().includes(searchLower) ||
      exportDetails?.templateLabel?.toLowerCase().includes(searchLower) ||
      exportDetails?.fileName?.toLowerCase().includes(searchLower) ||
      exportDetails?.source?.toLowerCase().includes(searchLower)
    );
  }), [logs, search]);

  const exportLogs = filteredLogs.filter(log => log.action === 'export');
  const reviewedCount = filteredLogs.filter(log => reviewsByLogId[log.id]?.status === "reviewed").length;
  const flaggedCount = filteredLogs.filter(log => reviewsByLogId[log.id]?.status === "flagged" || reviewsByLogId[log.id]?.status === "needs_follow_up").length;

  const markReviewed = async (logId: string, status: AuditReviewStatus = "reviewed", note?: string) => {
    const { error } = await saveReview(logId, status, note);
    toast({ title: error ? "Review not saved" : "Review saved", description: error ? error.message : "Audit review status has been recorded." });
  };

  const markFilteredReviewed = async () => {
    await Promise.all(filteredLogs.filter(log => !reviewsByLogId[log.id]).map(log => saveReview(log.id, "reviewed")));
    toast({ title: "Filtered events reviewed", description: `${filteredLogs.length} audit events were checked for persistent review status.` });
  };

  const openReviewDialog = (logId: string, status: AuditReviewStatus) => {
    const existing = reviewsByLogId[logId];
    setReviewDialogLogId(logId);
    setReviewStatus(existing?.status || status);
    setReviewNote(existing?.note || "");
  };

  const submitReviewDialog = async () => {
    if (!reviewDialogLogId) return;
    await markReviewed(reviewDialogLogId, reviewStatus, reviewNote);
    setReviewDialogLogId(null);
    setReviewNote("");
  };

  const clearReviewStatus = async (logId: string) => {
    const { error } = await clearReview(logId);
    toast({ title: error ? "Review not cleared" : "Review cleared", description: error ? error.message : "The review workflow state was removed." });
  };

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredLogs.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(filteredLogs.map(l => l.id)));
  };

  const bulkApply = async (status: AuditReviewStatus) => {
    if (selectedIds.size === 0) return;
    await Promise.all(Array.from(selectedIds).map(id => saveReview(id, status)));
    toast({ title: "Bulk review applied", description: `${selectedIds.size} events marked as ${status.replace(/_/g, " ")}.` });
    setSelectedIds(new Set());
  };

  const showPdfExportsOnly = () => {
    setActionFilter('export');
    setTableFilter('patient_notes');
  };

  return (
    <div className="flex-1 overflow-auto p-6 space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground flex items-center gap-2">
            <History className="w-6 h-6" />
            Audit Log
          </h1>
          <p className="text-muted-foreground">Track record access, edits, and PDF export activity</p>
          <div className="mt-2"><AuditIntegrityBadge /></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={showPdfExportsOnly}><Download className="w-4 h-4 mr-2" />PDF Exports Only</Button>
          <Button variant="outline" onClick={() => exportAuditLogsToCSV(filteredLogs, 'compliance_audit')} disabled={filteredLogs.length === 0}><FileText className="w-4 h-4 mr-2" />CSV</Button>
          <Button variant="outline" onClick={() => printAuditSummary(filteredLogs)} disabled={filteredLogs.length === 0}><Printer className="w-4 h-4 mr-2" />Print Report</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card><CardContent className="p-4"><p className="text-2xl font-bold text-foreground">{filteredLogs.length}</p><p className="text-xs text-muted-foreground">Filtered Events</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-2xl font-bold text-foreground">{exportLogs.length}</p><p className="text-xs text-muted-foreground">PDF Exports</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-2xl font-bold text-foreground">{reviewedCount}</p><p className="text-xs text-muted-foreground">Reviewed</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-2xl font-bold text-foreground">{flaggedCount}</p><p className="text-xs text-muted-foreground">Flagged</p></CardContent></Card>
      </div>

      <Card>
        <CardHeader>
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-[1fr_150px_180px_150px_140px_140px_auto]">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input placeholder="Search patient, template, filename, source..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10" />
            </div>
            <Select value={actionFilter} onValueChange={setActionFilter}>
              <SelectTrigger><SelectValue placeholder="Action" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Actions</SelectItem>
                <SelectItem value="create">Create</SelectItem>
                <SelectItem value="update">Update</SelectItem>
                <SelectItem value="delete">Delete</SelectItem>
                <SelectItem value="view">View</SelectItem>
                <SelectItem value="export">Export</SelectItem>
                <SelectItem value="disclose">Disclosure (AI)</SelectItem>
              </SelectContent>
            </Select>
            <Select value={tableFilter} onValueChange={setTableFilter}>
              <SelectTrigger><SelectValue placeholder="Table" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Records</SelectItem>
                <SelectItem value="patients">Patients</SelectItem>
                <SelectItem value="patient_notes">Notes</SelectItem>
                <SelectItem value="appointments">Appointments</SelectItem>
                <SelectItem value="prescriptions">Prescriptions</SelectItem>
                <SelectItem value="lab_results">Lab Results</SelectItem>
                <SelectItem value="vitals">Vitals</SelectItem>
                <SelectItem value="immunizations">Immunizations</SelectItem>
                <SelectItem value="patient_documents">Documents</SelectItem>
              </SelectContent>
            </Select>
            <Select value={dateRange} onValueChange={(value) => setDateRange(value as DateRangeFilter)}>
              <SelectTrigger><SelectValue placeholder="Date range" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="7d">Last 7 days</SelectItem>
                <SelectItem value="30d">Last 30 days</SelectItem>
                <SelectItem value="custom">Custom</SelectItem>
                <SelectItem value="all">All time</SelectItem>
              </SelectContent>
            </Select>
            <Input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} disabled={dateRange !== 'custom'} />
            <Input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} disabled={dateRange !== 'custom'} />
            <Button variant="secondary" onClick={markFilteredReviewed} disabled={filteredLogs.length === 0}><CheckCircle2 className="w-4 h-4 mr-2" />Review</Button>
          </div>
        </CardHeader>
        <CardContent>
          {selectedIds.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
              <span className="font-medium text-foreground">{selectedIds.size} selected</span>
              <div className="flex flex-wrap gap-2 ml-auto">
                <Button size="sm" variant="outline" onClick={() => bulkApply("reviewed")}><CheckCircle2 className="w-4 h-4 mr-1" />Mark reviewed</Button>
                <Button size="sm" variant="outline" onClick={() => bulkApply("flagged")}><AlertTriangle className="w-4 h-4 mr-1" />Flag</Button>
                <Button size="sm" variant="outline" onClick={() => bulkApply("needs_follow_up")}><Clock className="w-4 h-4 mr-1" />Follow-up</Button>
                <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>Clear</Button>
              </div>
            </div>
          )}
          {loading ? (
            <TableSkeleton rows={6} />
          ) : filteredLogs.length === 0 ? (
            <EmptyState
              icon={History}
              title="No audit events match your filters"
              description="Try widening the date range, clearing filters, or removing the search query."
            />
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-2 px-2 pb-1 text-xs text-muted-foreground">
                <Checkbox
                  checked={selectedIds.size > 0 && selectedIds.size === filteredLogs.length}
                  onCheckedChange={toggleSelectAll}
                  aria-label="Select all visible events"
                />
                <span>Select all visible</span>
              </div>
              {filteredLogs.map((log) => {
                const ActionIcon = getActionIcon(log.action);
                const TableIcon = getTableIcon(log.tableName);
                const exportDetails = getAuditExportDetails(log);
                const review = reviewsByLogId[log.id];
                const isReviewed = review?.status === "reviewed";
                const isSelected = selectedIds.has(log.id);
                return (
                  <div key={log.id} className={`flex flex-col gap-3 p-4 rounded-lg border transition-colors md:flex-row md:items-center ${isSelected ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}>
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={() => toggleSelect(log.id)}
                      aria-label="Select event"
                      className="mt-1 md:mt-0"
                    />
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${getActionColor(log.action)}`}>
                      <ActionIcon className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground capitalize">{log.action}</span>
                        <Badge variant="outline" className="text-xs"><TableIcon className="w-3 h-3 mr-1" />{formatTableName(log.tableName)}</Badge>
                        {isReviewed && <Badge variant="secondary" className="text-xs"><CheckCircle2 className="w-3 h-3 mr-1" />Reviewed</Badge>}
                        {review?.status === "flagged" && <Badge variant="destructive" className="text-xs"><AlertTriangle className="w-3 h-3 mr-1" />Flagged</Badge>}
                        {review?.status === "needs_follow_up" && <Badge variant="outline" className="text-xs"><Clock className="w-3 h-3 mr-1" />Needs follow-up</Badge>}
                        {exportDetails?.templateLabel && <Badge variant="outline" className="text-xs">Template: {exportDetails.templateLabel}</Badge>}
                        {exportDetails?.source && <Badge variant="outline" className="text-xs capitalize">{exportDetails.source}</Badge>}
                      </div>
                      {log.patientName && <p className="text-sm text-muted-foreground">Patient: {log.patientName}</p>}
                      {exportDetails?.fileName && <p className="mt-1 truncate text-xs text-muted-foreground">File: {exportDetails.fileName}</p>}
                      {review?.note && <p className="mt-1 text-xs text-muted-foreground">Reviewer note: {review.note}</p>}
                    </div>
                    <div className="flex items-center justify-between gap-3 md:justify-end md:text-right">
                      <div>
                        <p className="text-sm text-muted-foreground">{format(log.createdAt, 'MMM d, yyyy')}</p>
                        <p className="text-xs text-muted-foreground">{format(log.createdAt, 'h:mm a')}</p>
                      </div>
                      <div className="flex flex-wrap justify-end gap-2">
                        {!isReviewed && <Button variant="ghost" size="sm" onClick={() => markReviewed(log.id)}>Mark reviewed</Button>}
                        <Button variant="ghost" size="sm" onClick={() => openReviewDialog(log.id, review?.status || "flagged")}>Review note</Button>
                        {review && <Button variant="ghost" size="icon" onClick={() => clearReviewStatus(log.id)} aria-label="Clear review"><XCircle className="h-4 w-4" /></Button>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
      <Dialog open={Boolean(reviewDialogLogId)} onOpenChange={(open) => !open && setReviewDialogLogId(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Audit review note</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Select value={reviewStatus} onValueChange={(value) => setReviewStatus(value as AuditReviewStatus)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="reviewed">Reviewed</SelectItem>
                <SelectItem value="flagged">Flagged</SelectItem>
                <SelectItem value="needs_follow_up">Needs follow-up</SelectItem>
              </SelectContent>
            </Select>
            <Textarea value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} placeholder="Reviewer note" rows={4} />
          </div>
          <DialogFooter><Button onClick={submitReviewDialog}>Save review</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
