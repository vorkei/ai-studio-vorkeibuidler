import { useState, useEffect, useCallback } from 'react';
import { PomodoroState, PomodoroConfig, PomodoroTimer } from '../types';
import { DEFAULT_POMODORO_CONFIG } from '../data/pomodoro';
import { isTimeUp } from '../utils/time';

export const usePomodoro = (config: PomodoroConfig = DEFAULT_POMODORO_CONFIG): PomodoroTimer & {
  start: () => void;
  pause: () => void;
  reset: () => void;
} => {
  const [state, setState] = useState<PomodoroState>('idle');
  const [timeRemaining, setTimeRemaining] = useState<number>(config.workDuration);
  const [completedCycles, setCompletedCycles] = useState<number>(0);
  const [currentCycle, setCurrentCycle] = useState<number>(1);

  const tick = useCallback((): void => {
    setTimeRemaining((prev) => {
      if (isTimeUp(prev)) {
        return 0;
      }
      return prev - 1;
    });
  }, []);

  const start = useCallback((): void => {
    if (state === 'idle' && isTimeUp(timeRemaining)) {
      setTimeRemaining(config.workDuration);
    }
    setState('running');
  }, [state, timeRemaining, config.workDuration]);

  const pause = useCallback((): void => {
    setState('paused');
  }, []);

  const reset = useCallback((): void => {
    setState('idle');
    setTimeRemaining(config.workDuration);
    setCompletedCycles(0);
    setCurrentCycle(1);
  }, [config.workDuration]);

  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | null = null;

    if (state === 'running') {
      intervalId = setInterval(tick, 1000);
    } else if (intervalId) {
      clearInterval(intervalId);
    }

    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [state, tick]);

  useEffect(() => {
    if (state === 'running' && isTimeUp(timeRemaining)) {
      setCompletedCycles((prev) => {
        const newCycles = prev + 1;
        const newCycle = newCycles % config.cyclesBeforeLongBreak === 0 ? 1 : newCycles + 1;
        setCurrentCycle(newCycle);
        return newCycles;
      });
      setTimeRemaining(
        currentCycle % config.cyclesBeforeLongBreak === 0
          ? config.longBreakDuration
          : config.shortBreakDuration
      );
      setState('idle');
    }
  }, [timeRemaining, state, currentCycle, config]);

  return {
    state,
    timeRemaining,
    completedCycles,
    currentCycle,
    start,
    pause,
    reset,
  };
};