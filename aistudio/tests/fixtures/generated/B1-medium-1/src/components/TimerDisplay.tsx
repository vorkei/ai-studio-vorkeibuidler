import { TimerDisplayProps } from '../types';
import { formatTime } from '../utils/time';

export const TimerDisplay = ({ timeInSeconds }: TimerDisplayProps): JSX.Element => (
  <time
    aria-live="polite"
    aria-label={`Čas: ${formatTime(timeInSeconds)}`}
    className="timer-display"
  >
    {formatTime(timeInSeconds)}
  </time>
);