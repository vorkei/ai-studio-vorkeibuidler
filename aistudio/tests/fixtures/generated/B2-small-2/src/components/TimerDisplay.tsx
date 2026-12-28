import { TimerDisplayProps, TimerDisplayFormatted } from "../types";

const formatTime = (seconds: number): TimerDisplayFormatted => {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;

  return {
    minutes: minutes.toString().padStart(2, "0"),
    seconds: remainingSeconds.toString().padStart(2, "0"),
  };
};

export const TimerDisplay = ({ time, state }: TimerDisplayProps) => {
  const { minutes, seconds } = formatTime(time);

  return (
    <div
      className="timer-display"
      role="timer"
      aria-live="polite"
      aria-label="Zostávajúci čas"
    >
      <span className="timer-time" aria-label="Minúty">
        {minutes}
      </span>
      <span className="timer-separator" aria-hidden="true">
        :
      </span>
      <span className="timer-time" aria-label="Sekundy">
        {seconds}
      </span>
      {state === "idle" && (
        <p className="timer-hint" aria-live="polite">
          Kliknite na Štart pre začatie
        </p>
      )}
    </div>
  );
};