import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Square,
  Terminal,
} from 'lucide-react';
import type { ActivityStep } from '../../../shared/contracts/schemas';

export function formatStepCountSk(count: number): string {
  if (count === 1) return '1 krok';
  if (count >= 2 && count <= 4) return `${count} kroky`;
  return `${count} krokov`;
}

export function formatActivityDuration(steps: readonly ActivityStep[], nowMs: number): string {
  if (steps.length === 0) return '0 s';
  const start = steps.reduce((min, s) => Math.min(min, s.startedAt || nowMs), nowMs);
  const end = steps.reduce(
    (max, s) => Math.max(max, s.status === 'running' ? nowMs : (s.endedAt ?? s.startedAt ?? start)),
    start,
  );
  const seconds = Math.max(0, Math.round((end - start) / 1000));
  return `${seconds} s`;
}

function getPreviewLine(detail?: string): string {
  if (!detail) return '';
  return detail.replace(/\s+/g, ' ').trim();
}

export function buildTimelineSummary(
  steps: readonly ActivityStep[],
  isStreaming: boolean,
  durationLabel: string,
): string {
  const thoughtCount = steps.filter(s => s.kind === 'thought').length;
  const hasError = steps.some(s => s.status === 'error');
  const stopped = steps.some(s => s.kind === 'status' && /zastaven/i.test(s.title));
  const stepWord = formatStepCountSk(steps.length);

  if (isStreaming) {
    return thoughtCount > 0 ? `Uvažujem a pracujem… · ${durationLabel}` : `Pracujem… · ${durationLabel}`;
  }
  if (stopped) {
    return `Zastavené · ${stepWord}`;
  }
  if (hasError) {
    return `Zlyhalo · ${stepWord}`;
  }
  if (thoughtCount > 0) {
    return `${stepWord} a uvažovanie · ${durationLabel}`;
  }
  return `${stepWord} · ${durationLabel}`;
}

function StepIcon({ step }: { step: ActivityStep }) {
  if (step.kind === 'thought') {
    return (
      <Brain
        className={`w-3.5 h-3.5 shrink-0 ${step.status === 'running' ? 'text-[var(--text)]' : 'text-[var(--muted)]'}`}
        aria-hidden="true"
      />
    );
  }
  if (step.kind === 'context') {
    return <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />;
  }
  if (step.kind === 'artifact') {
    return <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />;
  }
  if (step.kind === 'status') {
    if (step.status === 'error') {
      return <AlertCircle className="w-3.5 h-3.5 shrink-0 text-[var(--danger)]" aria-hidden="true" />;
    }
    return <Square className="w-3 h-3 shrink-0 text-[var(--amber)]" aria-hidden="true" />;
  }
  return (
    <Terminal
      className={`w-3.5 h-3.5 shrink-0 ${step.status === 'running' ? 'text-[var(--text)]' : 'text-[var(--muted)]'}`}
      aria-hidden="true"
    />
  );
}

export interface ActivityTimelineProps {
  steps: ActivityStep[];
  isStreaming: boolean;
}

export function ActivityTimeline({ steps, isStreaming }: ActivityTimelineProps) {
  const panelId = useId();
  const [expanded, setExpanded] = useState<boolean>(isStreaming);
  const [openStepIds, setOpenStepIds] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const prevStreamingRef = useRef<boolean>(isStreaming);

  // Auto-expand while actively streaming and auto-collapse as soon as generation completes.
  useEffect(() => {
    if (!prevStreamingRef.current && isStreaming) {
      setExpanded(true);
    } else if (prevStreamingRef.current && !isStreaming) {
      setExpanded(false);
    }
    prevStreamingRef.current = isStreaming;
  }, [isStreaming]);

  useEffect(() => {
    if (!isStreaming) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isStreaming]);

  const durationLabel = useMemo(
    () => formatActivityDuration(steps, nowMs),
    [steps, nowMs],
  );
  const summaryLabel = useMemo(
    () => buildTimelineSummary(steps, isStreaming, durationLabel),
    [steps, isStreaming, durationLabel],
  );

  if (steps.length === 0) return null;

  const hasError = !isStreaming && steps.some(s => s.status === 'error');
  const hasThoughts = steps.some(s => s.kind === 'thought');
  const toggleStep = (id: string) => {
    setOpenStepIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="mb-2.5" data-activity-timeline={isStreaming ? 'running' : 'done'}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded(prev => !prev)}
        className="w-full min-h-[40px] max-md:min-h-[44px] -mx-1 px-1.5 py-1.5 rounded-[10px] flex items-center gap-2 text-left text-[12.5px] font-medium transition-colors hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60"
      >
        {isStreaming ? (
          <span className="inline-flex items-center gap-1 shrink-0" aria-hidden="true">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] vk-sparkle-dot-1" />
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] vk-sparkle-dot-2" />
          </span>
        ) : hasError ? (
          <AlertCircle className="w-3.5 h-3.5 shrink-0 text-[var(--danger)]" aria-hidden="true" />
        ) : hasThoughts ? (
          <Brain className="w-3.5 h-3.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
        ) : (
          <Terminal className="w-3.5 h-3.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
        )}

        <span
          className={`min-w-0 truncate tabular-nums ${
            isStreaming
              ? 'vk-shimmer-text'
              : hasError
                ? 'text-[var(--danger)]'
                : 'text-[var(--muted)]'
          }`}
        >
          {summaryLabel}
        </span>

        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--dim)]" aria-hidden="true" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--dim)]" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <div
          id={panelId}
          role="region"
          aria-label="Kroky uvažovania a generovania"
          className="vk-fade-slide-in mt-1 space-y-0.5 pl-1"
        >
          {steps.map(step => {
            const detailText = step.detail?.trim() ?? '';
            const previewLine = getPreviewLine(detailText);
            const isExpandable = detailText.length > 0 && (step.kind === 'thought' || detailText.length > 42 || detailText.includes('\n'));
            const isStepOpen = Boolean(openStepIds[step.id]);
            const isRunning = step.status === 'running' && isStreaming;

            return (
              <div key={step.id} className="min-w-0">
                {isExpandable ? (
                  <button
                    type="button"
                    aria-expanded={isStepOpen}
                    onClick={() => toggleStep(step.id)}
                    className="w-full min-h-[36px] max-md:min-h-[40px] px-1.5 py-1 rounded-[8px] flex items-center gap-2 text-left transition-colors hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60"
                  >
                    <StepIcon step={step} />
                    <span
                      className={`text-[12.5px] shrink-0 whitespace-nowrap ${
                        isRunning ? 'vk-shimmer-text font-medium' : 'text-[var(--text)]/90 font-medium'
                      }`}
                    >
                      {step.title}
                    </span>
                    {!isStepOpen && previewLine && (
                      <span className="min-w-0 flex-1 truncate rounded-[7px] bg-white/[0.045] px-2 py-0.5 text-[11.5px] text-[var(--muted)]">
                        {previewLine}
                      </span>
                    )}
                    <span className="ml-auto shrink-0 text-[var(--dim)]" aria-hidden="true">
                      {isStepOpen ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </span>
                  </button>
                ) : (
                  <div className="min-h-[32px] px-1.5 py-1 flex items-center gap-2 text-[12.5px]">
                    {isRunning ? (
                      <span className="inline-flex items-center gap-0.5 shrink-0 w-3.5 justify-center" aria-hidden="true">
                        <span className="w-1 h-1 rounded-full bg-[var(--muted)] vk-sparkle-dot-1" />
                        <span className="w-1 h-1 rounded-full bg-[var(--muted)] vk-sparkle-dot-2" />
                      </span>
                    ) : (
                      <StepIcon step={step} />
                    )}
                    <span
                      className={`shrink-0 whitespace-nowrap ${
                        isRunning ? 'vk-shimmer-text font-medium' : 'text-[var(--text)]/85'
                      }`}
                    >
                      {step.title}
                    </span>
                    {previewLine && (
                      <span className="min-w-0 truncate text-[12px] text-[var(--muted)]">
                        {previewLine}
                      </span>
                    )}
                  </div>
                )}

                {isExpandable && isStepOpen && (
                  <div className="vk-fade-slide-in ml-7 mr-1 mt-1 mb-2 rounded-[10px] border border-[var(--border)] bg-[var(--bg-terminal)] px-3 py-2 text-[12.5px] leading-[1.52] text-[var(--muted)] whitespace-pre-wrap break-words">
                    {detailText}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
