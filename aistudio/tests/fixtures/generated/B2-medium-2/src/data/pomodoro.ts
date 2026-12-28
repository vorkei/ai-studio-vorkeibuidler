import { PomodoroState, PomodoroStatus } from '../types';

export const INITIAL_POMODORO_STATE: PomodoroState = {
  minutes: 25,
  seconds: 0,
  status: 'idle',
  cyclesCompleted: 0,
};

export const POMODORO_DURATION = 25 * 60; // 25 minutes in seconds

export const SHORT_BREAK_DURATION = 5 * 60; // 5 minutes in seconds

export const LONG_BREAK_DURATION = 15 * 60; // 15 minutes in seconds

export const LONG_BREAK_INTERVAL = 4; // After 4 pomodoros, take a long break

export function getNextState(currentState: PomodoroState): PomodoroState {
  const totalSeconds = currentState.minutes * 60 + currentState.seconds;
  
  if (totalSeconds <= 0) {
    const newCycles = currentState.cyclesCompleted + 1;
    const shouldTakeLongBreak = newCycles % LONG_BREAK_INTERVAL === 0;
    const nextMinutes = shouldTakeLongBreak 
      ? Math.floor(LONG_BREAK_DURATION / 60) 
      : Math.floor(SHORT_BREAK_DURATION / 60);
    const nextSeconds = shouldTakeLongBreak 
      ? LONG_BREAK_DURATION % 60 
      : SHORT_BREAK_DURATION % 60;
    
    return {
      ...currentState,
      minutes: nextMinutes,
      seconds: nextSeconds,
      status: 'idle',
      cyclesCompleted: newCycles,
    };
  }
  
  return currentState;
}

export function getInitialWorkState(): PomodoroState {
  return {
    ...INITIAL_POMODORO_STATE,
    status: 'idle',
  };
}

export function getInitialBreakState(isLongBreak: boolean): PomodoroState {
  const duration = isLongBreak ? LONG_BREAK_DURATION : SHORT_BREAK_DURATION;
  return {
    minutes: Math.floor(duration / 60),
    seconds: duration % 60,
    status: 'idle',
    cyclesCompleted: 0,
  };
}