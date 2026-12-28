import { useState, useEffect, useCallback } from 'react';
import { PomodoroState, PomodoroStatus, PomodoroAction } from '../types';
import { INITIAL_POMODORO_STATE, getNextState } from '../data/pomodoro';

export function pomodoroReducer(state: PomodoroState, action: PomodoroAction): PomodoroState {
  switch (action.type) {
    case 'START':
      return { ...state, status: 'running' };
    case 'PAUSE':
      return { ...state, status: 'paused' };
    case 'RESET':
      return INITIAL_POMODORO_STATE;
    case 'TICK': {
      if (state.status !== 'running') return state;
      
      let newSeconds = state.seconds - 1;
      let newMinutes = state.minutes;
      
      if (newSeconds < 0) {
        newSeconds = 59;
        newMinutes -= 1;
      }
      
      const newState: PomodoroState = {
        ...state,
        minutes: newMinutes,
        seconds: newSeconds,
      };
      
      if (newMinutes < 0 || (newMinutes === 0 && newSeconds === 0)) {
        return getNextState(newState);
      }
      
      return newState;
    }
    default:
      return state;
  }
}

export function usePomodoro(initialState: PomodoroState = INITIAL_POMODORO_STATE): {
  state: PomodoroState;
  start: () => void;
  pause: () => void;
  reset: () => void;
} {
  const [state, dispatch] = useState<PomodoroState>(initialState);

  const start = useCallback(() => dispatch({ type: 'START' }), []);
  const pause = useCallback(() => dispatch({ type: 'PAUSE' }), []);
  const reset = useCallback(() => dispatch({ type: 'RESET' }), []);

  useEffect(() => {
    let intervalId: NodeJS.Timeout | null = null;

    if (state.status === 'running') {
      intervalId = setInterval(() => {
        dispatch({ type: 'TICK' });
      }, 1000);
    }

    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [state.status]);

  useEffect(() => {
    if (state.status === 'idle' && state.minutes === 25 && state.seconds === 0 && state.cyclesCompleted > 0) {
      const audio = new Audio('https://assets.mixkit.co/sfx/preview/mixkit-alarm-digital-clock-beep-989.mp3');
      audio.play().catch(() => {});
    }
  }, [state]);

  return {
    state,
    start,
    pause,
    reset,
  };
}