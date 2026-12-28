import { CycleCounterProps } from '../types';

export function CycleCounter({ count }: CycleCounterProps) {
  return (
    <div className="cycle-counter">
      <p>
        Dokončené cykly: <span aria-label="Počet dokončených pomodoro cyklov">{count}</span>
      </p>
    </div>
  );
}