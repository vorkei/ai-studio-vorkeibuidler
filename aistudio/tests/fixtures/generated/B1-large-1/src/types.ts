export type TimerStatus = "idle" | "running" | "paused" | "finished";

export interface PomodoroState {
  remainingSeconds: number;
  status: TimerStatus;
  completedCycles: number;
}

export const POMODORO_DURATION_SECONDS = 25 * 60;

export const STORAGE_KEY = "pomodoro-casovac:cycles";
