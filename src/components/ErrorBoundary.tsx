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
        className={`w-full h-full flex items-center justify-center bg-[#171717] text-[#FAFAFA] ${
          compact ? 'p-4' : 'p-8 min-h-[260px]'
        }`}
      >
        <div
          className={`w-full rounded-[12px] border border-red-500/25 bg-[#1B1B1E] space-y-4 ${
            compact ? 'max-w-[380px] p-4' : 'max-w-[460px] p-6'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-red-500/10 border border-red-500/25 flex items-center justify-center shrink-0 text-red-400">
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-[14px] font-semibold text-[#FAFAFA] leading-snug">
                {label} narazil na nečakanú chybu
              </h2>
              <p className="text-[12px] text-[#A1A1AA] leading-relaxed">
                Tvoje uložené koncepty a ostatné panely zostali nedotknuté. Obnov zobrazenie panela.
              </p>
            </div>
          </div>

          <details className="rounded-lg border border-white/[0.07] bg-[#141416] px-3 py-2 text-[11px] text-[#A1A1AA]">
            <summary className="cursor-pointer select-none font-medium text-[#D4D4D8]">
              Technický detail chyby
            </summary>
            <pre className="mt-2 font-mono text-[11px] text-red-300 whitespace-pre-wrap break-words max-h-[140px] overflow-y-auto">
              {error.message || 'Neznáma chyba renderovania.'}
            </pre>
          </details>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={this.handleReset}
              className="h-8 px-3.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-[#052E16] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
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
