import { TimerProps } from '../types';
import { formatTime } from '../lib/formatTime';

export function TimerDisplay({ minutes, seconds }: TimerProps): JSX.Element {
  return (
    <div className="timer-display" aria-live="polite">
      <time dateTime={`PT${minutes}M${seconds}S`} className="timer-time">
        {formatTime(minutes, seconds)}
      </time>
    </div>
  );
}