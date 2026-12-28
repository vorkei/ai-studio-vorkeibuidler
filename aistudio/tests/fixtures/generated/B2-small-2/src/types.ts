export type TimerState = 'idle' | 'running' | 'paused';

export interface TimerData {
  initialTime: number;
  currentTime: number;
  state: TimerState;
}

export interface PomodoroState {
  timer: TimerData;
  completedCycles: number;
}

export type TimerAction =
  | { type: 'START' }
  | { type: 'PAUSE' }
  | { type: 'RESET' }
  | { type: 'TICK'; payload: number }
  | { type: 'COMPLETE_CYCLE' };

export type ControlButtonProps = {
  onStart: () => void;
  onPause: () => void;
  onReset: () => void;
  isRunning: boolean;
  isPaused: boolean;
};

export type TimerDisplayProps = {
  time: number;
  state: TimerState;
};

export type CycleCounterProps = {
  count: number;
};

export type AppLayoutProps = {
  children: React.ReactNode;
};

export type TimerDisplayFormatted = {
  minutes: string;
  seconds: string;
};