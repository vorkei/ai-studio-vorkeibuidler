import { TimerControlsProps, TimerAction } from "../types";

const TimerControls = ({ onAction, state }: TimerControlsProps) => {
  const getButtonProps = (action: TimerAction) => {
    const isDisabled = 
      (action === "start" && state === "running") ||
      (action === "pause" && state !== "running") ||
      (action === "reset" && state === "idle");

    return {
      disabled: isDisabled,
      "aria-label": getAriaLabel(action),
    };
  };

  const getAriaLabel = (action: TimerAction): string => {
    switch (action) {
      case "start":
        return "Štartovať časovač";
      case "pause":
        return "Pauzovať časovač";
      case "reset":
        return "Resetovať časovač";
      default:
        return "Ovládanie časovača";
    }
  };

  return (
    <section aria-label="Ovládanie časovača" className="timer-controls">
      <button
        type="button"
        className="control-button"
        onClick={() => onAction("start")}
        {...getButtonProps("start")}
      >
        Štart
      </button>
      <button
        type="button"
        className="control-button"
        onClick={() => onAction("pause")}
        {...getButtonProps("pause")}
      >
        Pauza
      </button>
      <button
        type="button"
        className="control-button"
        onClick={() => onAction("reset")}
        {...getButtonProps("reset")}
      >
        Reset
      </button>
    </section>
  );
};

export default TimerControls;