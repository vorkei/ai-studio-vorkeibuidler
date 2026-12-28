import { useReducer } from "react";
import { PomodoroState, TimerAction } from "../types";
import { useTimer } from "./useTimer";

function pomodoroReducer(
  state: PomodoroState,
  action: TimerAction
): PomodoroState {
  switch (action.type) {
    case "START":
      return {
        ...state,
        timer: {
          ...state.timer,
          state: "running",
        },
      };
    case "PAUSE":
      return {
        ...state,
        timer: {
          ...state.timer,
          state: "paused",
        },
      };
    case "RESET":
      return {
        timer: {
          ...state.timer,
          initialTime: 25 * 60,
          currentTime: 25 * 60,
          state: "idle",
        },
        completedCycles: 0,
      };
    case "TICK":
      return {
        ...state,
        timer: {
          ...state.timer,
          currentTime: action.payload,
        },
      };
    case "COMPLETE_CYCLE":
      return {
        ...state,
        completedCycles: state.completedCycles + 1,
      };
    default:
      return state;
  }
}

export function usePomodoro(initialTime: number = 25 * 60): PomodoroState {
  const timerData = useTimer(initialTime);

  const [pomodoroState, dispatch] = useReducer(pomodoroReducer, {
    timer: timerData,
    completedCycles: 0,
  });

  const handleStart = () => {
    if (pomodoroState.timer.currentTime <= 0) {
      dispatch({
        type: "RESET",
      });
    }
    dispatch({ type: "START" });
  };

  const handlePause = () => {
    dispatch({ type: "PAUSE" });
  };

  const handleReset = () => {
    dispatch({ type: "RESET" });
  };

  const handleTick = (newTime: number) => {
    dispatch({
      type: "TICK",
      payload: newTime,
    });

    if (newTime <= 0) {
      dispatch({ type: "COMPLETE_CYCLE" });
      dispatch({ type: "RESET" });
    }
  };

  return {
    ...pomodoroState,
    timer: {
      ...pomodoroState.timer,
      currentTime: timerData.currentTime,
      state: timerData.state,
    },
    handleStart,
    handlePause,
    handleReset,
    handleTick,
  };
}