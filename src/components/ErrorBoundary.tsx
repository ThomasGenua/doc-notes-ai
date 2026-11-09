import { Component, ErrorInfo, ReactNode } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import { useSyncExternalStore } from 'react';
import { Button } from "@/components/ui/button";
import { trackError } from "@/lib/errorTracker";
import { isChunkLoadFailure } from "@/lib/clientFaultShield";
import { markChunkUnavailable, reloadBlocked, subscribeUpdateSafety, updateSnapshot } from '@/lib/updateSafety';

interface Props {
  children: ReactNode;
  fallback?: (error: Error, reset: () => void) => ReactNode;
}

interface State {
  error: Error | null;
}

/** User-facing copy only — never surface stack traces or library messages. */
export function BusyServerMessage({ onRetry, onReload }: { onRetry?: () => void; onReload?: () => void }) {
  useSyncExternalStore(subscribeUpdateSafety, updateSnapshot, updateSnapshot);
  const blocked = reloadBlocked();
  return (
    <div className="min-h-[50vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full text-center space-y-4 rounded-xl border border-border bg-card p-8 shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-foreground">Server is busy</h2>
          <p className="text-sm text-muted-foreground">
            We could not load this page right now. Your tab has not been reloaded. Try again, or save or recover your work before reloading.
          </p>
        </div>
        <div className="flex justify-center gap-2">
          {onRetry && (
            <Button variant="outline" onClick={onRetry}>
              <RotateCcw className="mr-2 h-4 w-4" />Try again
            </Button>
          )}
          <Button disabled={blocked} onClick={() => {
            if (reloadBlocked()) return;
            // This fallback may have unmounted the editor and its save dialog.
            // Do not pretend it can save that draft or automatically reload it.
            if (onReload) onReload();
            else if (window.confirm('Reload this page? Any work not saved or recoverable on the server or desktop may be lost.')) window.location.reload();
          }}>Reload app</Button>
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

  componentDidCatch(error: Error, _info: ErrorInfo) {
    trackError(undefined, "react");
    // A screen whose code could not be fetched comes back only with a page
    // load: React keeps the failed import, so "Try again" would fail again.
    if (isChunkLoadFailure(error)) markChunkUnavailable();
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
