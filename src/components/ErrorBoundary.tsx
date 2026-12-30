import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button, Card } from './ui';

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Short panel name shown in recovery message (e.g. "Náhľad projektu"). */
  scopeLabel?: string;
  /** When any value changes, a previously caught error is cleared automatically. */
  resetKeys?: readonly unknown[];
  /** Optional compact styling for inline panes. */
  compact?: boolean;
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

function keysEqual(a?: readonly unknown[], b?: readonly unknown[]): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

/**
 * Recoverable React ErrorBoundary that isolates render crashes so drafts and
 * neighboring workspace panes remain intact.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && !keysEqual(prevProps.resetKeys, this.props.resetKeys)) {
      this.setState({ error: null });
    }
  }

  private handleReset = () => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    const label = this.props.scopeLabel ?? 'Tento panel';
    const compact = this.props.compact ?? false;

    return (
      <div
        role="alert"
        className={`w-full h-full flex items-center justify-center bg-canvas text-ink ${compact ? 'p-4' : 'p-8'}`}
      >
        <Card className="w-full max-w-md p-5 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 shrink-0 text-danger" aria-hidden="true" />
            <div className="space-y-1 min-w-0">
              <h2 className="text-body font-semibold">{label} narazil na nečakanú chybu</h2>
              <p className="text-ui text-muted">Uložené projekty a ostatné panely sú v poriadku.</p>
            </div>
          </div>
          <details className="text-ui text-muted">
            <summary className="flex items-center font-medium">Technický detail chyby</summary>
            <pre className="mt-2 max-h-36 overflow-y-auto rounded-sm bg-code p-3 font-mono text-caption whitespace-pre-wrap break-words">
              {error.message || 'Neznáma chyba renderovania.'}
            </pre>
          </details>
          <div className="flex justify-end">
            <Button variant="primary" icon={<RotateCcw className="w-4 h-4" aria-hidden="true" />} onClick={this.handleReset}>
              Obnoviť panel
            </Button>
          </div>
        </Card>
      </div>
    );
  }
}
