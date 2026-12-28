export type PomodoroState = 'idle' | 'running' | 'paused';

export interface PomodoroConfig {
  workDuration: number; // in seconds (default: 25 * 60)
  shortBreakDuration: number; // in seconds
  longBreakDuration: number; // in seconds
  cyclesBeforeLongBreak: number;
}

export interface PomodoroTimer {
  state: PomodoroState;
  timeRemaining: number; // in seconds
  completedCycles: number;
  currentCycle: number;
}

export interface TimerDisplayProps {
  timeInSeconds: number;
}

export interface ControlButtonsProps {
  state: PomodoroState;
  onStart: () => void;
  onPause: () => void;
  onReset: () => void;
}

export interface CounterProps {
  count: number;
  label: string;
}

export type LocalStorageKey = 'pomodoroConfig' | 'pomodoroTimer' | 'pomodoroStats';

export interface LocalStorageReturn<T> {
  value: T | null;
  setValue: (newValue: T) => void;
  removeValue: () => void;
}