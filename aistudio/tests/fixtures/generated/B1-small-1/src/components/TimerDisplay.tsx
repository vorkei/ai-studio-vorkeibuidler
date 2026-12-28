import { TimerDisplayProps } from "../types";

const TimerDisplay = ({ time, state }: TimerDisplayProps) => {
  const getStatusText = (): string => {
    switch (state) {
      case "running":
        return "Beží...";
      case "paused":
        return "Pauzované";
      case "idle":
        return "Čaká na štart";
      default:
        return "Čaká na štart";
    }
  };

  return (
    <section aria-label="Časovač" className="timer-display">
      <div className="timer-time" aria-live="polite" aria-atomic="true">
        {time}
      </div>
      <div className="timer-status" aria-label="Stav časovača">
        {getStatusText()}
      </div>
    </section>
  );
};

export default TimerDisplay;