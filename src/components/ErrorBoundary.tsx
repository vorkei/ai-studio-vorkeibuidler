import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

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
        className={`w-full h-full flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text)] ${
          compact ? 'p-4' : 'p-8 min-h-[260px]'
        }`}
      >
        <div
          className={`w-full rounded-[20px] vk-card border-[var(--danger)]/30 space-y-4 ${
            compact ? 'max-w-[380px] p-4' : 'max-w-[460px] p-6'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-[12px] bg-[var(--danger-soft)] border border-[var(--danger)]/30 flex items-center justify-center shrink-0 text-[var(--danger)]">
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-[14px] font-semibold text-[var(--text)] leading-snug">
                {label} narazil na nečakanú chybu
              </h2>
              <p className="text-[12px] text-[var(--muted)] leading-relaxed">
                Tvoje uložené koncepty a ostatné panely zostali nedotknuté. Obnov zobrazenie panela.
              </p>
            </div>
          </div>

          <details className="rounded-[12px] vk-terminal px-3 py-2 text-[11px] text-[var(--muted)]">
            <summary className="cursor-pointer select-none font-medium text-[var(--text)]">
              Technický detail chyby
            </summary>
            <pre className="mt-2 font-mono text-[11px] text-[var(--danger)] whitespace-pre-wrap break-words max-h-[140px] overflow-y-auto vk-scroll-clean">
              {error.message || 'Neznáma chyba renderovania.'}
            </pre>
          </details>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={this.handleReset}
              className="min-h-[38px] px-4 rounded-[999px] bg-[var(--accent)] hover:brightness-110 text-[var(--accent-ink)] text-[12px] font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Obnoviť panel
            </button>
          </div>
        </div>
      </div>
    );
  }
}
