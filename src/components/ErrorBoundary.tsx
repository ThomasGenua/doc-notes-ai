import { Component, ErrorInfo, ReactNode } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trackError } from "@/lib/errorTracker";
import { isChunkLoadFailure, reloadForCurrentBuild } from "@/lib/clientFaultShield";

interface Props {
  children: ReactNode;
  fallback?: (error: Error, reset: () => void) => ReactNode;
}

interface State {
  error: Error | null;
}

/** User-facing copy only — never surface stack traces or library messages. */
export function BusyServerMessage({ onRetry, onReload }: { onRetry?: () => void; onReload?: () => void }) {
  return (
    <div className="min-h-[50vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full text-center space-y-4 rounded-xl border border-border bg-card p-8 shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-foreground">Server is busy</h2>
          <p className="text-sm text-muted-foreground">
            We could not load this page right now. Please try again in a moment.
          </p>
        </div>
        <div className="flex justify-center gap-2">
          {onRetry && (
            <Button variant="outline" onClick={onRetry}>
              <RotateCcw className="mr-2 h-4 w-4" />Try again
            </Button>
          )}
          <Button onClick={onReload ?? (() => window.location.reload())}>Reload app</Button>
        </div>
      </div>
    </div>
  );
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("ErrorBoundary caught:", error, info);
    trackError(error, "react", { componentStack: info.componentStack });
    // A screen whose code could not be fetched comes back only with a page
    // load: React keeps the failed import, so "Try again" would fail again.
    if (isChunkLoadFailure(error)) reloadForCurrentBuild();
  }

  reset = () => this.setState({ error: null });

  render() {
    if (this.state.error) {
      if (this.props.fallback) return this.props.fallback(this.state.error, this.reset);
      return <BusyServerMessage onRetry={this.reset} />;
    }
    return this.props.children;
  }
}
