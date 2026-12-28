export type PomodoroStatus = 'idle' | 'running' | 'paused';

export interface PomodoroState {
  minutes: number;
  seconds: number;
  status: PomodoroStatus;
  cyclesCompleted: number;
}

export type PomodoroAction = 
  | { type: 'START' }
  | { type: 'PAUSE' }
  | { type: 'RESET' }
  | { type: 'TICK' };

export interface TimerProps {
  minutes: number;
  seconds: number;
}

export interface ControlButtonsProps {
  status: PomodoroStatus;
  onStart: () => void;
  onPause: () => void;
  onReset: () => void;
}

export interface CycleCounterProps {
  count: number;
}