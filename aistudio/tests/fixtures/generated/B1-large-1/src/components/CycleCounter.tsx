import { formatCycles } from "../utils/format";

interface CycleCounterProps {
  completedCycles: number;
}

export function CycleCounter({ completedCycles }: CycleCounterProps): JSX.Element {
  return (
    <section aria-label="Počítadlo dokončených cyklov" className="cycle-counter">
      <span className="cycle-counter__icon" aria-hidden="true">
        🍅
      </span>
      <p className="cycle-counter__text" aria-live="polite">
        {formatCycles(completedCycles)}
      </p>
    </section>
  );
}
