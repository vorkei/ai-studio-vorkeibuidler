import { ControlButtonsProps } from '../types';

export function ControlButtons({
  status,
  onStart,
  onPause,
  onReset,
}: ControlButtonsProps): JSX.Element {
  return (
    <div className="control-buttons" role="group" aria-label="Ovládanie časovača">
      {status === 'idle' && (
        <button
          type="button"
          onClick={onStart}
          className="btn btn-start"
          aria-label="Štart"
        >
          Štart
        </button>
      )}
      {status === 'running' && (
        <button
          type="button"
          onClick={onPause}
          className="btn btn-pause"
          aria-label="Pauza"
        >
          Pauza
        </button>
      )}
      {status === 'paused' && (
        <button
          type="button"
          onClick={onStart}
          className="btn btn-start"
          aria-label="Pokračovať"
        >
          Pokračovať
        </button>
      )}
      <button
        type="button"
        onClick={onReset}
        className="btn btn-reset"
        aria-label="Reset"
        disabled={status === 'idle' && minutes === 25 && seconds === 0}
      >
        Reset
      </button>
    </div>
  );
}