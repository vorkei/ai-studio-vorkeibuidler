import { formatTime } from "../utils/format";
import type { TimerStatus } from "../types";

interface TimerDisplayProps {
  remainingSeconds: number;
  status: TimerStatus;
}

const STATUS_LABEL: Record<TimerStatus, string> = {
  idle: "Pripravený na štart",
  running: "Sústredenie prebieha",
  paused: "Pozastavené",
  finished: "Cyklus dokončený!",
};

export default function TimerDisplay({ remainingSeconds, status }: TimerDisplayProps): JSX.Element {
  return (
    <section
      className="timer-display"
      aria-live="polite"
      aria-label={`Zostávajúci čas: ${formatTime(remainingSeconds)}`}
    >
      <p className="timer-status">{STATUS_LABEL[status]}</p>
      <p className="timer-time" role="timer">
        {formatTime(remainingSeconds)}
      </p>
    </section>
  );
}
