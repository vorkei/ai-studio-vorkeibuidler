export type TimerState = 'idle' | 'running' | 'paused';

export interface TimerData {
  initialTime: number;
  currentTime: number;
  state: TimerState;
}

export interface CounterData {
  count: number;
}

export type TimerAction = 'start' | 'pause' | 'reset';

export interface TimerControlsProps {
  onAction: (action: TimerAction) => void;
  state: TimerState;
}

export interface TimerDisplayProps {
  time: number;
  state: TimerState;
}

export interface CounterDisplayProps {
  count: number;
}

export interface LayoutProps {
  children: React.ReactNode;
}

export interface TimerContextType {
  timer: TimerData;
  counter: CounterData;
  startTimer: () => void;
  pauseTimer: () => void;
  resetTimer: () => void;
  incrementCounter: () => void;
}