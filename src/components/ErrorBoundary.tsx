import { Component, ErrorInfo, ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trackError } from "@/lib/errorTracker";

interface Props {
  children: ReactNode;
  fallback?: (error: Error, reset: () => void) => ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("ErrorBoundary caught:", error, info);
    // Also route it through the tracker, which reports it to the server.
    // Without this a React render crash — the failure that blanks a whole
    // screen and is therefore the most visible kind to the clinician — was the
    // one kind that never left the browser, because it does not surface as a
    // window error or an unhandled rejection.
    //
    // componentStack is passed as context, which trackError records locally and
    // deliberately does not transmit: it names components, and on this app a
    // component name is occasionally a patient-facing label.
    trackError(error, "react", { componentStack: info.componentStack });
  }

  reset = () => this.setState({ error: null });

  render() {
    if (this.state.error) {
      if (this.props.fallback) return this.props.fallback(this.state.error, this.reset);
      return (
        <div className="min-h-[50vh] flex items-center justify-center p-6">
          <div className="max-w-md w-full text-center space-y-4 rounded-xl border border-border bg-card p-8 shadow-sm">
            <div className="mx-auto w-12 h-12 rounded-full bg-destructive/10 flex items-center justify-center">
              <AlertTriangle className="w-6 h-6 text-destructive" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-foreground">Something went wrong</h2>
              <p className="text-sm text-muted-foreground">
                This view crashed unexpectedly. You can retry without losing the rest of your session.
              </p>
            </div>
            {this.state.error.message && (
              <pre className="text-xs text-left bg-muted text-muted-foreground rounded-md p-3 overflow-auto max-h-32">
                {this.state.error.message}
              </pre>
            )}
            <div className="flex justify-center gap-2">
              <Button variant="outline" onClick={this.reset}>
                <RotateCcw className="w-4 h-4 mr-2" />Try again
              </Button>
              <Button onClick={() => window.location.reload()}>Reload app</Button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
