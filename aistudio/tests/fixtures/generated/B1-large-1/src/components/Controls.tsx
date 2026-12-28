import type { TimerStatus } from "../types";

interface ControlsProps {
  status: TimerStatus;
  onStart: () => void;
  onPause: () => void;
  onReset: () => void;
}

export default function Controls({ status, onStart, onPause, onReset }: ControlsProps): JSX.Element {
  const isRunning = status === "running";
  const isFinished = status === "finished";

  return (
    <div className="controls" role="group" aria-label="Ovládanie časovača">
      <button
        type="button"
        className="btn btn-primary"
        onClick={onStart}
        disabled={isRunning}
      >
        {isFinished ? "Nový cyklus" : "Štart"}
      </button>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={onPause}
        disabled={!isRunning}
      >
        Pauza
      </button>
      <button
        type="button"
        className="btn btn-ghost"
        onClick={onReset}
        disabled={status === "idle"}
      >
        Reset
      </button>
    </div>
  );
}
