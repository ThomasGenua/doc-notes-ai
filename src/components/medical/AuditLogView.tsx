import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
  Download
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { format } from "date-fns";

interface AuditLog {
  id: string;
  action: string;
  tableName: string;
  recordId?: string;
  patientId?: string;
  patientName?: string;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  createdAt: Date;
}

export function AuditLogView() {
  const { user } = useAuth();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [actionFilter, setActionFilter] = useState<string>("all");
  const [tableFilter, setTableFilter] = useState<string>("all");

  useEffect(() => {
    if (user) {
      fetchLogs();
    }
  }, [user, actionFilter, tableFilter]);

  const fetchLogs = async () => {
    if (!user) return;
    setLoading(true);

    let query = supabase
      .from('audit_logs')
      .select('*')
      .eq('physician_id', user.id)
      .order('created_at', { ascending: false })
      .limit(100);

    if (actionFilter !== 'all') {
      query = query.eq('action', actionFilter);
    }

    if (tableFilter !== 'all') {
      query = query.eq('table_name', tableFilter);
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
        oldValues: log.old_values as Record<string, unknown> | undefined,
        newValues: log.new_values as Record<string, unknown> | undefined,
        createdAt: new Date(log.created_at),
      })));
    }

    setLoading(false);
  };

  const getActionIcon = (action: string) => {
    switch (action) {
      case 'create': return Plus;
      case 'update': return Pencil;
      case 'delete': return Trash2;
      case 'view': return Eye;
      case 'export': return Download;
      default: return History;
    }
  };

  const getActionColor = (action: string) => {
    switch (action) {
      case 'create': return 'bg-green-100 text-green-700 dark:bg-green-900/30';
      case 'update': return 'bg-blue-100 text-blue-700 dark:bg-blue-900/30';
      case 'delete': return 'bg-red-100 text-red-700 dark:bg-red-900/30';
      case 'view': return 'bg-muted text-muted-foreground';
      case 'export': return 'bg-purple-100 text-purple-700 dark:bg-purple-900/30';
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

  const formatTableName = (table: string) => {
    return table.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
  };

  const getExportDetails = (log: AuditLog) => {
    if (log.action !== 'export') return null;
    const values = log.newValues || {};
    return {
      templateLabel: typeof values.templateLabel === 'string' ? values.templateLabel : undefined,
      fileName: typeof values.fileName === 'string' ? values.fileName : undefined,
      source: typeof values.source === 'string' ? values.source.replace(/-/g, ' ') : undefined,
    };
  };

  const filteredLogs = logs.filter(log => {
    if (!search) return true;
    const searchLower = search.toLowerCase();
    return (
      log.patientName?.toLowerCase().includes(searchLower) ||
      log.tableName.toLowerCase().includes(searchLower) ||
      log.action.toLowerCase().includes(searchLower)
    );
  });

  return (
    <div className="flex-1 overflow-auto p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground flex items-center gap-2">
            <History className="w-6 h-6" />
            Audit Log
          </h1>
          <p className="text-muted-foreground">Track all changes to patient records</p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Search logs..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10"
              />
            </div>
            <Select value={actionFilter} onValueChange={setActionFilter}>
              <SelectTrigger className="w-[150px]">
                <SelectValue placeholder="Action" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Actions</SelectItem>
                <SelectItem value="create">Create</SelectItem>
                <SelectItem value="update">Update</SelectItem>
                <SelectItem value="delete">Delete</SelectItem>
                <SelectItem value="view">View</SelectItem>
                <SelectItem value="export">Export</SelectItem>
              </SelectContent>
            </Select>
            <Select value={tableFilter} onValueChange={setTableFilter}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="Table" />
              </SelectTrigger>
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
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-center py-8 text-muted-foreground">
              Loading audit logs...
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <History className="w-12 h-12 mx-auto mb-3 opacity-50" />
              <p>No audit logs found</p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredLogs.map((log) => {
                const ActionIcon = getActionIcon(log.action);
                const TableIcon = getTableIcon(log.tableName);
                const exportDetails = getExportDetails(log);
                return (
                  <div 
                    key={log.id} 
                    className="flex items-center gap-4 p-4 rounded-lg border border-border hover:bg-muted/50 transition-colors"
                  >
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${getActionColor(log.action)}`}>
                      <ActionIcon className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground capitalize">{log.action}</span>
                        <Badge variant="outline" className="text-xs">
                          <TableIcon className="w-3 h-3 mr-1" />
                          {formatTableName(log.tableName)}
                        </Badge>
                      </div>
                      {log.patientName && (
                        <p className="text-sm text-muted-foreground">
                          Patient: {log.patientName}
                        </p>
                      )}
                      {exportDetails && (
                        <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                          {exportDetails.templateLabel && <p>Template: {exportDetails.templateLabel}</p>}
                          {exportDetails.fileName && <p className="truncate">File: {exportDetails.fileName}</p>}
                          {exportDetails.source && <p className="capitalize">Source: {exportDetails.source}</p>}
                        </div>
                      )}
                    </div>
                    <div className="text-right">
                      <p className="text-sm text-muted-foreground">
                        {format(log.createdAt, 'MMM d, yyyy')}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {format(log.createdAt, 'h:mm a')}
                      </p>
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
