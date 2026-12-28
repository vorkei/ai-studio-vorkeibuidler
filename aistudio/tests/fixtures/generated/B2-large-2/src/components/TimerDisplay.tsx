import { formatSecondsToMMSS } from "../lib/format";
import type { TimerStatus } from "../types";

interface TimerDisplayProps {
  remainingSeconds: number;
  status: TimerStatus;
}

const STATUS_LABEL: Record<TimerStatus, string> = {
  idle: "Pripravené",
  running: "Beží…",
  paused: "Pozastavené",
  finished: "Hotovo!",
};

export function TimerDisplay({ remainingSeconds, status }: TimerDisplayProps) {
  return (
    <section
      className="timer-display"
      aria-live="polite"
      aria-label={`Zostávajúci čas: ${formatSecondsToMMSS(remainingSeconds)}`}
    >
      <p className="timer-status" data-status={status}>
        {STATUS_LABEL[status]}
      </p>
      <p className="timer-time" role="timer">
        {formatSecondsToMMSS(remainingSeconds)}
      </p>
    </section>
  );
}
