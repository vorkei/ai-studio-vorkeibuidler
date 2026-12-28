import { CycleCounterProps } from "../types";

const formatCycleCount = (count: number): string => {
  return new Intl.NumberFormat("sk-SK").format(count);
};

export function CycleCounter({ count }: CycleCounterProps) {
  return (
    <section
      className="cycle-counter"
      aria-label="Počet dokončených Pomodoro cyklov"
      aria-live="polite"
    >
      <h2 className="cycle-counter__title">Dokončené cykly</h2>
      <div className="cycle-counter__value">{formatCycleCount(count)}</div>
    </section>
  );
}