import { formatCycleCount } from "../lib/format";

export interface CycleCounterProps {
  completedCycles: number;
}

export function CycleCounter({ completedCycles }: CycleCounterProps) {
  return (
    <section
      className="cycle-counter"
      aria-label="Počítadlo dokončených pomodoro cyklov"
    >
      <span className="cycle-counter__label">Dokončené pomodoro</span>
      <span
        className="cycle-counter__value"
        role="status"
        aria-live="polite"
        aria-label={`${formatCycleCount(completedCycles)} dokončených cyklov`}
      >
        {formatCycleCount(completedCycles)}
      </span>
    </section>
  );
}
