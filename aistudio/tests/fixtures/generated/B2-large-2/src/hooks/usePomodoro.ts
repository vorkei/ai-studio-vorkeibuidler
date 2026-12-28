import { useCallback, useEffect, useRef, useState } from "react";
import { loadState, saveState, createInitialState } from "../data/pomodoro";
import { POMODORO_DURATION_SECONDS, type PomodoroState, type TimerStatus } from "../types";

export interface PomodoroController {
  remainingSeconds: number;
  status: TimerStatus;
  completedCycles: number;
  start: () => void;
  pause: () => void;
  reset: () => void;
}

export function usePomodoro(): PomodoroController {
  const [state, setState] = useState<PomodoroState>(
    () => loadState() ?? createInitialState()
  );
  const intervalRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    saveState(state);
  }, [state]);

  useEffect(() => {
    if (state.status === "running") {
      intervalRef.current = window.setInterval(() => {
        setState((prev) => {
          if (prev.remainingSeconds <= 1) {
            return {
              remainingSeconds: 0,
              status: "finished",
              completedCycles: prev.completedCycles + 1,
            };
          }
          return { ...prev, remainingSeconds: prev.remainingSeconds - 1 };
        });
      }, 1000);
    } else {
      clearTimer();
    }
    return clearTimer;
  }, [state.status, clearTimer]);

  const start = useCallback(() => {
    setState((prev) => {
      if (prev.status === "finished") {
        return {
          remainingSeconds: POMODORO_DURATION_SECONDS,
          status: "running",
          completedCycles: prev.completedCycles,
        };
      }
      if (prev.status === "idle" || prev.status === "paused") {
        return { ...prev, status: "running" };
      }
      return prev;
    });
  }, []);

  const pause = useCallback(() => {
    setState((prev) =>
      prev.status === "running" ? { ...prev, status: "paused" } : prev
    );
  }, []);

  const reset = useCallback(() => {
    setState((prev) => ({
      remainingSeconds: POMODORO_DURATION_SECONDS,
      status: "idle",
      completedCycles: prev.completedCycles,
    }));
  }, []);

  return {
    remainingSeconds: state.remainingSeconds,
    status: state.status,
    completedCycles: state.completedCycles,
    start,
    pause,
    reset,
  };
}
