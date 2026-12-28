import { useEffect, useState } from "react";
import { TimerState } from "../types";
import { formatTime, getInitialTimerData } from "../data/timerData";

export const useTimer = () => {
  const [timer, setTimer] = useState(getInitialTimerData());

  useEffect(() => {
    let intervalId: NodeJS.Timeout;

    if (timer.state === "running") {
      intervalId = setInterval(() => {
        setTimer((prev) => {
          if (prev.currentTime <= 1) {
            clearInterval(intervalId);
            return {
              ...prev,
              currentTime: 0,
              state: "idle",
            };
          }
          return {
            ...prev,
            currentTime: prev.currentTime - 1,
          };
        });
      }, 1000);
    }

    return () => {
      if (intervalId) {
        clearInterval(intervalId);
      }
    };
  }, [timer.state]);

  const startTimer = () => {
    if (timer.state !== "running") {
      setTimer((prev) => ({
        ...prev,
        state: "running",
      }));
    }
  };

  const pauseTimer = () => {
    if (timer.state === "running") {
      setTimer((prev) => ({
        ...prev,
        state: "paused",
      }));
    }
  };

  const resetTimer = () => {
    setTimer(getInitialTimerData());
  };

  const formattedTime = formatTime(timer.currentTime);

  return {
    time: timer.currentTime,
    formattedTime,
    state: timer.state,
    startTimer,
    pauseTimer,
    resetTimer,
  };
};