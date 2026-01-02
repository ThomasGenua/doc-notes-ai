import { useEffect } from "react";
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
  FlaskConical,
  Pill
} from "lucide-react";
import { useClinicalAlerts, ClinicalAlert } from "@/hooks/useClinicalAlerts";
import { format } from "date-fns";

interface ClinicalAlertsWidgetProps {
  patientId?: string;
  compact?: boolean;
}

export function ClinicalAlertsWidget({ patientId, compact = false }: ClinicalAlertsWidgetProps) {
  const { alerts, loading, generateAlerts, dismissAlert, criticalCount, warningCount } = useClinicalAlerts(patientId);

  useEffect(() => {
    // Generate alerts on mount
    generateAlerts();
  }, []);

  const getSeverityIcon = (severity: ClinicalAlert['severity']) => {
    switch (severity) {
      case 'critical': return AlertCircle;
      case 'warning': return AlertTriangle;
      case 'info': return Info;
    }
  };

  const getSeverityColor = (severity: ClinicalAlert['severity']) => {
    switch (severity) {
      case 'critical': return 'bg-destructive/10 border-destructive text-destructive';
      case 'warning': return 'bg-amber-100 border-amber-500 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';
      case 'info': return 'bg-blue-100 border-blue-500 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400';
    }
  };

  const getAlertTypeIcon = (type: ClinicalAlert['alertType']) => {
    switch (type) {
      case 'abnormal-vital': return Activity;
      case 'overdue-immunization': return Syringe;
      case 'lab-abnormal': return FlaskConical;
      case 'drug-allergy': return Pill;
    }
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6">
          <div className="animate-pulse text-muted-foreground text-center">
            Loading alerts...
          </div>
        </CardContent>
      </Card>
    );
  }

  if (alerts.length === 0) {
    return null;
  }

  const displayedAlerts = compact ? alerts.slice(0, 3) : alerts;

  return (
    <Card className={criticalCount > 0 ? 'border-destructive' : warningCount > 0 ? 'border-amber-500' : ''}>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-500" />
            Clinical Alerts
          </div>
          <div className="flex gap-2">
            {criticalCount > 0 && (
              <Badge variant="destructive">{criticalCount} Critical</Badge>
            )}
            {warningCount > 0 && (
              <Badge className="bg-amber-500 text-white">{warningCount} Warning</Badge>
            )}
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {displayedAlerts.map((alert) => {
          const SeverityIcon = getSeverityIcon(alert.severity);
          const TypeIcon = getAlertTypeIcon(alert.alertType);
          return (
            <div
              key={alert.id}
              className={`flex items-start gap-3 p-3 rounded-lg border ${getSeverityColor(alert.severity)}`}
            >
              <div className="flex-shrink-0 mt-0.5">
                <SeverityIcon className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <TypeIcon className="w-4 h-4" />
                  <span className="font-medium">{alert.title}</span>
                </div>
                {alert.description && (
                  <p className="text-sm opacity-80">{alert.description}</p>
                )}
                {alert.patientName && !patientId && (
                  <p className="text-xs mt-1 opacity-70">Patient: {alert.patientName}</p>
                )}
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="flex-shrink-0 h-6 w-6"
                onClick={() => dismissAlert(alert.id)}
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
          );
        })}
        {compact && alerts.length > 3 && (
          <p className="text-sm text-muted-foreground text-center pt-2">
            +{alerts.length - 3} more alerts
          </p>
        )}
      </CardContent>
    </Card>
  );
}
