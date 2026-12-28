import { TimerState } from "../types";

const INITIAL_TIME_MINUTES = 25;
const INITIAL_TIME_SECONDS = 0;

export const getInitialTimerData = (): { initialTime: number; currentTime: number; state: TimerState } => {
  const initialTime = INITIAL_TIME_MINUTES * 60 + INITIAL_TIME_SECONDS;
  return {
    initialTime,
    currentTime: initialTime,
    state: 'idle',
  };
};

export const formatTime = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes.toString().padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`;
};

export const resetTimerData = (): { initialTime: number; currentTime: number; state: TimerState } => {
  const initialTime = INITIAL_TIME_MINUTES * 60 + INITIAL_TIME_SECONDS;
  return {
    initialTime,
    currentTime: initialTime,
    state: 'idle',
  };
};