import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertTriangle,
  AlertCircle,
  Info,
  X,
  Activity,
  Syringe,
  ClipboardList,
  FlaskConical,
  Pill
} from "lucide-react";
import { useClinicalAlerts, sortAlerts, type ClinicalAlert, type ClinicalAlertsState } from "@/hooks/useClinicalAlerts";
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface ClinicalAlertsWidgetProps {
  patientId?: string;
  compact?: boolean;
  /** Opens the chart an alert is about. Rows are plain text without it. */
  onSelectPatient?: (patientId: string, patientName?: string) => void;
  /**
   * Alerts the caller already holds. The chart passes its own so that the tab
   * badge and this list are one list and a dismissal shows in both.
   */
  alertsState?: ClinicalAlertsState;
}

/** Alerts shown before "+N more" in the compact widget. */
const COMPACT_ROWS = 3;

export function ClinicalAlertsWidget({ patientId, compact = false, onSelectPatient, alertsState }: ClinicalAlertsWidgetProps) {
  const ui = useUiTranslation();
  const own = useClinicalAlerts(patientId, { enabled: !alertsState });
  const { alerts, loading, loadFailed, fetchAlerts, generateAlerts, dismissAlert, criticalCount, warningCount } = alertsState ?? own;
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    // Generate alerts on mount
    generateAlerts();
  }, []);

  // Both of these lookups need a fallback, and not for tidiness. severity and
  // alert_type are plain text columns, so a value outside the handful the UI
  // knows about is a row the database will happily store — from a future
  // migration, another writer, or a hand-inserted row. Returning undefined
  // renders <undefined /> and React throws "Element type is invalid", which
  // the ErrorBoundary catches by blanking the entire dashboard, for every load,
  // until someone deletes the row. Found by inserting an alert with an
  // unrecognised type while testing realtime, which is a good deal luckier than
  // finding it from a support call.
  const getSeverityIcon = (severity: ClinicalAlert['severity']) => {
    switch (severity) {
      case 'critical': return AlertCircle;
      case 'warning': return AlertTriangle;
      case 'info': return Info;
      default: return Info;
    }
  };

  const getSeverityColor = (severity: ClinicalAlert['severity']) => {
    switch (severity) {
      case 'critical': return 'bg-destructive/10 border-destructive text-destructive';
      case 'warning': return 'bg-warning border-warning text-warning dark:bg-warning/10 dark:text-warning';
      case 'info': return 'bg-info border-info text-info dark:bg-info/10 dark:text-info';
      default: return 'bg-info border-info text-info dark:bg-info/10 dark:text-info';
    }
  };

  const getAlertTypeIcon = (type: ClinicalAlert['alertType']) => {
    switch (type) {
      case 'abnormal-vital': return Activity;
      case 'overdue-immunization': return Syringe;
      case 'lab-abnormal': return FlaskConical;
      case 'drug-allergy': return Pill;
      case 'patient-screening': return ClipboardList;
      default: return AlertCircle;
    }
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6">
          <div className="animate-pulse text-muted-foreground text-center">
            {ui("Loading alerts...")}
          </div>
        </CardContent>
      </Card>
    );
  }

  // An empty list that is really a failed read must not look like "no alerts":
  // the widget disappears when there is nothing to show, and a dashboard that
  // hides an unacknowledged critical alert because a request failed is worse
  // than one that says it could not look.
  if (loadFailed && alerts.length === 0) {
    return (
      <Card className="border-warning">
        <CardContent className="p-4 flex items-center justify-between gap-3" role="alert">
          <span className="text-sm">{ui("Clinical alerts could not be loaded.")}</span>
          <Button size="sm" variant="outline" onClick={() => void fetchAlerts()}>{ui("Try again")}</Button>
        </CardContent>
      </Card>
    );
  }

  if (alerts.length === 0) {
    return null;
  }

  // Whatever order they arrive in, the most severe are on top.
  const ordered = sortAlerts(alerts);
  const collapsed = compact && !expanded;
  const displayedAlerts = collapsed ? ordered.slice(0, COMPACT_ROWS) : ordered;
  const hidden = ordered.length - COMPACT_ROWS;

  return (
    <Card className={criticalCount > 0 ? 'border-destructive' : warningCount > 0 ? 'border-warning' : ''}>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-warning" />
            {ui("Clinical Alerts")}
          </div>
          <div className="flex gap-2">
            {criticalCount > 0 && (
              <Badge variant="destructive">{criticalCount} {ui("Critical")}</Badge>
            )}
            {warningCount > 0 && (
              <Badge className="bg-warning text-primary-foreground">{warningCount} {ui("Warning")}</Badge>
            )}
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {displayedAlerts.map((alert) => {
          const SeverityIcon = getSeverityIcon(alert.severity);
          const TypeIcon = getAlertTypeIcon(alert.alertType);
          const patientLabel = alert.patientName ?? '';
          const opensChart = Boolean(onSelectPatient && alert.patientId);
          const body = (
            <>
              <div className="flex items-center gap-2 mb-1">
                <TypeIcon className="w-4 h-4" />
                <span className="font-medium">{alert.title}</span>
              </div>
              {alert.description && (
                <p className="text-sm opacity-80">{alert.description}</p>
              )}
              {alert.patientName && !patientId && (
                <p className="text-xs mt-1 opacity-70">{ui("Patient:")} {alert.patientName}</p>
              )}
            </>
          );
          return (
            <div
              key={alert.id}
              className={`flex items-start gap-3 p-3 rounded-lg border ${getSeverityColor(alert.severity)}`}
            >
              <div className="flex-shrink-0 mt-0.5">
                <SeverityIcon className="w-5 h-5" />
              </div>
              {opensChart ? (
                <button
                  type="button"
                  className="flex-1 min-w-0 text-left rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={ui("Open the chart for {name}: {alert}", { name: patientLabel, alert: alert.title })}
                  onClick={() => onSelectPatient!(alert.patientId!, alert.patientName)}
                >
                  {body}
                </button>
              ) : (
                <div className="flex-1 min-w-0">{body}</div>
              )}
              <Button
                variant="ghost"
                size="icon"
                className="flex-shrink-0 h-6 w-6"
                aria-label={ui("Dismiss")}
                onClick={() => dismissAlert(alert.id)}
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
          );
        })}
        {compact && hidden > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full text-muted-foreground"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? ui("Show fewer alerts") : ui("+{count} more alerts", { count: hidden })}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
