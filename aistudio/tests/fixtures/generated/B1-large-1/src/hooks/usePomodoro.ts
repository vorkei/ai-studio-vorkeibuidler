import { useCallback, useEffect, useRef, useState } from "react";
import {
  POMODORO_DURATION_SECONDS,
  type PomodoroState,
  type TimerStatus,
} from "../types";
import { loadCompletedCycles, saveCompletedCycles } from "../data/pomodoro";

export interface UsePomodoroResult extends PomodoroState {
  start: () => void;
  pause: () => void;
  reset: () => void;
}

export function usePomodoro(): UsePomodoroResult {
  const [remainingSeconds, setRemainingSeconds] = useState<number>(
    POMODORO_DURATION_SECONDS
  );
  const [status, setStatus] = useState<TimerStatus>("idle");
  const [completedCycles, setCompletedCycles] = useState<number>(() =>
    loadCompletedCycles()
  );
  const intervalRef = useRef<number | null>(null);

  const clearTimer = useCallback((): void => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearTimer();
  }, [clearTimer]);

  const finishCycle = useCallback((): void => {
    clearTimer();
    setStatus("finished");
    setRemainingSeconds(0);
    setCompletedCycles((prev) => {
      const next = prev + 1;
      saveCompletedCycles(next);
      return next;
    });
  }, [clearTimer]);

  useEffect(() => {
    if (status !== "running") return;
    intervalRef.current = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          finishCycle();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearTimer();
  }, [status, finishCycle, clearTimer]);

  const start = useCallback((): void => {
    setStatus((prev) => {
      if (prev === "running") return prev;
      if (prev === "finished") {
        setRemainingSeconds(POMODORO_DURATION_SECONDS);
      }
      return "running";
    });
  }, []);

  const pause = useCallback((): void => {
    setStatus((prev) => (prev === "running" ? "paused" : prev));
  }, []);

  const reset = useCallback((): void => {
    clearTimer();
    setRemainingSeconds(POMODORO_DURATION_SECONDS);
    setStatus("idle");
  }, [clearTimer]);

  return {
    remainingSeconds,
    status,
    completedCycles,
    start,
    pause,
    reset,
  };
}
