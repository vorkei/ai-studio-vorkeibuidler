import { ControlButtonProps } from "../types";

export const ControlButtons = (
  props: ControlButtonProps
) => {
  const {
    onStart,
    onPause,
    onReset,
    isRunning,
    isPaused,
  } = props;

  return (
    <div className="control-buttons" role="group" aria-label="Ovládanie časovača">
      {!isRunning && !isPaused && (
        <button
          className="control-button control-button--start"
          onClick={onStart}
          aria-label="Štart časovača"
          aria-keyshortcuts="Enter"
        >
          Štart
        </button>
      )}

      {isRunning && (
        <button
          className="control-button control-button--pause"
          onClick={onPause}
          aria-label="Pauza časovača"
          aria-keyshortcuts="Enter"
        >
          Pauza
        </button>
      )}

      {(isRunning || isPaused) && (
        <button
          className="control-button control-button--reset"
          onClick={onReset}
          aria-label="Reset časovača"
          aria-keyshortcuts="Escape"
        >
          Reset
        </button>
      )}
    </div>
  );
};