import type { PomodoroController } from "../hooks/usePomodoro";

type ControlsProps = Pick<PomodoroController, "status" | "start" | "pause" | "reset">;

export function Controls({ status, start, pause, reset }: ControlsProps) {
  const isRunning = status === "running";
  const isFinished = status === "finished";

  return (
    <div className="controls" role="group" aria-label="Ovládanie časovača">
      <button
        type="button"
        className="btn btn-primary"
        onClick={start}
        disabled={isRunning}
      >
        {isFinished ? "Nový cyklus" : "Štart"}
      </button>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={pause}
        disabled={!isRunning}
      >
        Pauza
      </button>
      <button type="button" className="btn btn-ghost" onClick={reset}>
        Reset
      </button>
    </div>
  );
}
