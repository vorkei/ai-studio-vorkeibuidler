import { ControlButtonsProps } from '../types';

export const ControlButtons = ({
  state,
  onStart,
  onPause,
  onReset,
}: ControlButtonsProps): JSX.Element => (
  <div className="control-buttons">
    <button
      type="button"
      onClick={onStart}
      disabled={state === 'running'}
      aria-label="Štart"
      className="btn btn-start"
    >
      Štart
    </button>
    <button
      type="button"
      onClick={onPause}
      disabled={state !== 'running'}
      aria-label="Pauza"
      className="btn btn-pause"
    >
      Pauza
    </button>
    <button
      type="button"
      onClick={onReset}
      disabled={state === 'idle' && timeInSeconds === config.workDuration}
      aria-label="Reset"
      className="btn btn-reset"
    >
      Reset
    </button>
  </div>
);