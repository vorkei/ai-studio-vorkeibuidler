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
        className={`w-4 h-4 shrink-0 ${step.status === 'running' ? 'text-ink' : 'text-muted'}`}
        aria-hidden="true"
      />
    );
  }
  if (step.kind === 'context') {
    return <FileText className="w-4 h-4 shrink-0 text-muted" aria-hidden="true" />;
  }
  if (step.kind === 'artifact') {
    return <CheckCircle2 className="w-4 h-4 shrink-0 text-accent" aria-hidden="true" />;
  }
  if (step.kind === 'status') {
    if (step.status === 'error') {
      return <AlertCircle className="w-4 h-4 shrink-0 text-danger" aria-hidden="true" />;
    }
    return <Square className="w-3 h-3 shrink-0 text-amber" aria-hidden="true" />;
  }
  return (
    <Terminal
      className={`w-4 h-4 shrink-0 ${step.status === 'running' ? 'text-ink' : 'text-muted'}`}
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
    <div className="mb-3" data-activity-timeline={isStreaming ? 'running' : 'done'}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded(prev => !prev)}
        className="w-full min-h-10 px-1 py-2 rounded-sm flex items-center gap-2 text-left text-ui font-medium hover:bg-hover"
      >
        {isStreaming ? (
          <span className="w-2 h-2 mx-1 shrink-0 rounded-pill bg-accent animate-breathe" aria-hidden="true" />
        ) : hasError ? (
          <AlertCircle className="w-4 h-4 shrink-0 text-danger" aria-hidden="true" />
        ) : hasThoughts ? (
          <Brain className="w-4 h-4 shrink-0 text-muted" aria-hidden="true" />
        ) : (
          <Terminal className="w-4 h-4 shrink-0 text-muted" aria-hidden="true" />
        )}

        <span
          className={`min-w-0 truncate tabular-nums ${
            isStreaming
              ? 'text-ink'
              : hasError
                ? 'text-danger'
                : 'text-muted'
          }`}
        >
          {summaryLabel}
        </span>

        {expanded ? (
          <ChevronDown className="w-4 h-4 shrink-0 text-dim" aria-hidden="true" />
        ) : (
          <ChevronRight className="w-4 h-4 shrink-0 text-dim" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <div
          id={panelId}
          role="region"
          aria-label="Kroky uvažovania a generovania"
          className="animate-rise mt-1 space-y-1"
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
                    className="w-full min-h-9 px-1 py-1 rounded-sm flex items-center gap-2 text-left hover:bg-hover"
                  >
                    <StepIcon step={step} />
                    <span
                      className={`text-ui shrink-0 whitespace-nowrap ${
                        isRunning ? 'animate-breathe font-medium' : 'font-medium'
                      }`}
                    >
                      {step.title}
                    </span>
                    {!isStepOpen && previewLine && (
                      <span className="min-w-0 flex-1 truncate text-caption text-muted">
                        {previewLine}
                      </span>
                    )}
                    <span className="ml-auto shrink-0 text-dim" aria-hidden="true">
                      {isStepOpen ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </span>
                  </button>
                ) : (
                  <div className="min-h-8 px-1 py-1 flex items-center gap-2 text-ui">
                    {isRunning ? (
                      <span className="w-2 h-2 mx-1 shrink-0 rounded-pill bg-accent animate-breathe" aria-hidden="true" />
                    ) : (
                      <StepIcon step={step} />
                    )}
                    <span
                      className={`shrink-0 whitespace-nowrap ${
                        isRunning ? 'animate-breathe font-medium' : ''
                      }`}
                    >
                      {step.title}
                    </span>
                    {previewLine && (
                      <span className="min-w-0 truncate text-caption text-muted">
                        {previewLine}
                      </span>
                    )}
                  </div>
                )}

                {isExpandable && isStepOpen && (
                  <div className="animate-rise ml-7 mt-1 mb-2 rounded-sm bg-code px-3 py-2 text-ui text-muted whitespace-pre-wrap break-words">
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
